/**
 * The runner's Durable Object, driven with a fake storage, container and gateway (`cloudflare:workers` stubbed below):
 * a queue never sits without an alarm, failures and sign-in skips are counted into its health, and its person is
 * mailed once a day per problem as health turns bad. Fake values throughout.
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

const STUB = "export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env; } }";
const HOOKS = `export async function resolve(specifier, context, next) {
  if (specifier === "cloudflare:workers") return { url: "data:text/javascript," + encodeURIComponent(${JSON.stringify(STUB)}), shortCircuit: true };
  return next(specifier, context);
}`;
register(`data:text/javascript,${encodeURIComponent(HOOKS)}`);
const { BotRunner } = await import("../src/runner.js");
const { BATCH_MS } = await import("../src/ledger.js");
const { STUCK_GRACE_MS } = await import("../src/health.js");

const WHO = { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" };

function fake({ start = () => ({ skip: "no key" }), containerStarts = true } = {}) {
  const data = new Map();
  let alarm = null;
  const waits = [];
  const calls = [];
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => {
      if (typeof key === "object") for (const [k, v] of Object.entries(key)) data.set(k, structuredClone(v));
      else data.set(key, structuredClone(value));
    },
    delete: async (key) => data.delete(key),
    getAlarm: async () => alarm,
    setAlarm: async (at) => {
      alarm = at;
    },
  };
  const container = {
    running: false,
    start() {
      if (!containerStarts) throw new Error("no capacity");
      this.running = true;
    },
    setInactivityTimeout: async () => undefined,
    exec: async () => {
      throw new Error("no exec in a test");
    },
    destroy: async function () {
      this.running = false;
    },
  };
  const ctx = { storage, container, waitUntil: (promise) => waits.push(promise), blockConcurrencyWhile: (work) => work() };
  const env = {
    GATEWAY: {
      fetch: async (request) => {
        const path = new URL(request.url).pathname;
        const body = await request.json();
        calls.push({ path, body });
        const answer = path === "/runner/start" ? start(body) : { ok: true };
        return new Response(JSON.stringify(answer));
      },
    },
  };
  const runner = new BotRunner(ctx, env);
  return {
    runner,
    data,
    calls,
    alerts: () => calls.filter((each) => each.path === "/runner/alert"),
    alarm: () => alarm,
    setAlarm: (at) => (alarm = at),
    settle: async () => {
      while (waits.length > 0) await waits.shift();
    },
  };
}

const deliver = (runner, extra = {}) => runner.deliver({ ...WHO, item: { type: "routine", note: "areas/finance/routines/weekly.md" }, urgent: false, ...extra });

test("a run with no key: the bot reads as needing a sign-in, and its person is mailed once today", async () => {
  const bot = fake();
  await deliver(bot.runner);
  await bot.runner.alarm();
  await bot.settle();
  const status = await bot.runner.status();
  assert.equal(status.health.ok, false);
  assert.equal(status.health.why, "no sign-in");
  assert.equal(bot.alerts().length, 1);
  assert.deepEqual(Object.keys(bot.alerts()[0].body).sort(), ["bot", "botName", "owner", "why", "words", "workspaceId"]);
  assert.equal(bot.alerts()[0].body.why, "no sign-in");

  // The same problem again, the same day: no second mail.
  await deliver(bot.runner);
  await bot.runner.alarm();
  await bot.runner.status();
  await bot.settle();
  assert.equal(bot.alerts().length, 1);
});

test("three containers that won't start: retried, not dropped, then failing and mailed once", async () => {
  const bot = fake({ start: () => ({ run: { model: "claude-sonnet-5-5", env: {} } }), containerStarts: false });
  await deliver(bot.runner);
  for (let i = 0; i < 3; i += 1) {
    await bot.runner.alarm();
    assert.equal((await bot.data.get("queue")).length, 1, "the routine is kept for the retry");
    assert.ok(bot.alarm() > Date.now(), "and a retry is armed");
  }
  await bot.settle();
  const status = await bot.runner.status();
  assert.equal(status.health.why, "failing");
  assert.equal(bot.alerts().length, 1);
  assert.equal(bot.alerts()[0].body.why, "failing");
  await bot.runner.alarm();
  await bot.settle();
  assert.equal(bot.alerts().length, 1, "a fourth failure the same day mails nothing new");
});

test("the gateway unreachable: the queue is kept and retried, never dropped", async () => {
  const bot = fake({ start: () => null });
  await deliver(bot.runner);
  await bot.runner.alarm();
  assert.equal((await bot.data.get("queue")).length, 1);
  assert.equal(await bot.data.get("state"), "waiting");
  assert.ok(bot.alarm() > Date.now());
});

test("watchdog: status and deliver re-arm a queue left without an alarm", async () => {
  const bot = fake();
  await deliver(bot.runner);
  bot.setAlarm(null);
  await bot.runner.status();
  assert.ok(bot.alarm() !== null && bot.alarm() <= Date.now(), "status armed it now");

  // A run whose poll alarm was lost is polled again when mail comes.
  const running = fake();
  await running.data.set("state", "running");
  await running.data.set("run", { startedAt: Date.now(), model: "m" });
  running.runner.ctx.container.running = true;
  running.runner.ctx.container.exec = async () => ({ exitCode: Promise.resolve(1) });
  await deliver(running.runner);
  assert.ok(running.alarm() !== null, "the run is polled again");

  // An alarm long past never ran: armed again.
  const stale = fake();
  await deliver(stale.runner);
  stale.setAlarm(Date.now() - 60 * 60 * 1000);
  await stale.runner.status();
  assert.ok(stale.alarm() > Date.now() - 1000);
});

test("stuck: mail waiting long past its window with no run is named, and mailed once", async () => {
  const bot = fake();
  await deliver(bot.runner);
  bot.data.set("queuedAt", Date.now() - 2 * BATCH_MS - STUCK_GRACE_MS - 60_000);
  const status = await bot.runner.status();
  await bot.settle();
  assert.equal(status.health.why, "stuck");
  assert.equal(bot.alerts().length, 1);
  await bot.runner.status();
  await bot.settle();
  assert.equal(bot.alerts().length, 1);
});

test("an alert the gateway never answered is tried again on the next check", async () => {
  const bot = fake();
  const fetch = bot.runner.env.GATEWAY.fetch;
  let down = true;
  bot.runner.env.GATEWAY.fetch = async (request) => (down && new URL(request.url).pathname === "/runner/alert" ? Promise.reject(new Error("down")) : fetch(request));
  await deliver(bot.runner);
  await bot.runner.alarm();
  await bot.settle();
  down = false;
  await bot.runner.status();
  await bot.settle();
  assert.equal(bot.alerts().length, 1);
});
