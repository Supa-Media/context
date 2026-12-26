/**
 * When the runner tells a bot's person it stopped, driven with a fake storage and gateway: a bot freed a moment ago is
 * not stuck, and a notice the gateway refused is tried again, a few times (`docs/decisions/app-and-console/
 * bot-stop-notices.md`). Fake values throughout.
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
const { ALERT_RETRY_MS, ALERT_TRIES } = await import("../src/health.js");
const WHO = { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" };

/** A runner whose gateway answers `start` and `alert`; its container never starts. */
function fake({ start = () => ({ skip: "no key" }), alert = () => ({ ok: true }) } = {}) {
  const data = new Map();
  let alarm = null;
  const waits = [];
  const calls = [];
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => {
      for (const [k, v] of typeof key === "object" ? Object.entries(key) : [[key, value]]) data.set(k, structuredClone(v));
    },
    delete: async (key) => data.delete(key),
    getAlarm: async () => alarm,
    setAlarm: async (at) => {
      alarm = at;
    },
  };
  const container = { running: false, setInactivityTimeout: async () => undefined, destroy: async () => undefined };
  const ctx = { storage, container, waitUntil: (promise) => waits.push(promise), blockConcurrencyWhile: (work) => work() };
  const fetch = async (request) => {
    const path = new URL(request.url).pathname;
    calls.push({ path, body: await request.json() });
    return new Response(JSON.stringify(path === "/runner/start" ? start() : path === "/runner/alert" ? alert() : { ok: true }));
  };
  return {
    runner: new BotRunner(ctx, { GATEWAY: { fetch } }),
    data,
    calls,
    alerts: () => calls.filter((each) => each.path === "/runner/alert"),
    settle: async () => {
      while (waits.length > 0) await waits.shift();
    },
  };
}
const deliver = (runner) => runner.deliver({ ...WHO, item: { type: "routine", note: "areas/finance/routines/weekly.md" }, urgent: false });

test("mail left from a long run is not stuck when the run ends, nor when a pause does", async () => {
  const bot = fake({ start: () => null });
  await deliver(bot.runner);
  await bot.settle();
  const long = Date.now() - 60 * 60 * 1000;
  bot.data.set("queuedAt", long);
  bot.data.set("state", "running");
  bot.data.set("run", { startedAt: long, harness: "claude-code", model: "test" });
  await bot.runner.alarm();
  await bot.settle();
  assert.equal(bot.data.get("state"), "waiting", "the run ended with its mail still queued");
  assert.equal(bot.data.get("queuedAt"), long);
  assert.deepEqual((await bot.runner.status()).health, { ok: true });
  // A pause that ends while Context can't be reached waits again; it is not stuck since before the pause.
  for (const end of [(runner) => runner.alarm(), (runner) => runner.raise({ usd: 5 })]) {
    const paused = fake({ start: () => null });
    await deliver(paused.runner);
    await paused.settle();
    paused.data.set("queuedAt", long);
    paused.data.set("state", "paused");
    await end(paused.runner);
    await paused.runner.status();
    await paused.settle();
    assert.equal(paused.data.get("state"), "waiting");
    assert.equal(paused.alerts().length, 0);
  }
});

test("a refused notice is owed: tried again later, and given up after a few tries", async () => {
  let refuse = true;
  const bot = fake({ alert: () => (refuse ? { skip: "not mailed" } : { ok: true }) });
  const look = async () => {
    await bot.runner.status();
    await bot.settle();
  };
  const later = () => {
    const alerts = bot.data.get("alerts");
    bot.data.set("alerts", { ...alerts, owed: { ...alerts.owed, at: alerts.owed.at - ALERT_RETRY_MS } });
  };
  await deliver(bot.runner);
  await bot.runner.alarm();
  await look();
  await look();
  assert.equal(bot.alerts().length, 1, "not on every look");
  later();
  await look();
  assert.equal(bot.alerts().length, 2);
  refuse = false;
  later();
  await look();
  assert.equal(bot.alerts().length, 3);
  assert.deepEqual(bot.data.get("alerts").sent, ["no sign-in"]);
  await look();
  assert.equal(bot.alerts().length, 3, "sent once, then quiet");
});

test("a pause notice that did not go out is asked for again, a few times", async () => {
  let mailed = false;
  const bot = fake({ start: () => ({ skip: "limit", paused: true, mailed }) });
  await deliver(bot.runner);
  for (let i = 0; i < ALERT_TRIES + 1; i += 1) await bot.runner.alarm();
  const asked = bot.calls.filter((each) => each.path === "/runner/start").map((each) => each.body.pausedMailed);
  assert.deepEqual(asked, [false, false, false, true]);
  await bot.runner.raise({ usd: 5 });
  mailed = true;
  await bot.runner.alarm();
  assert.equal(bot.data.get("ledger").pausedMailed, true, "one that went out is not sent again");
});

test("a brief Context outage mails nobody and keeps the work (SUPA-465)", async () => {
  const bot = fake({ start: () => ({ skip: "workspace busy" }) });
  await deliver(bot.runner);
  await bot.runner.alarm();
  await bot.settle();
  assert.equal(bot.alerts().length, 0);
  assert.equal(bot.data.get("queue").length, 1);
  assert.equal(bot.data.get("state"), "waiting");
  assert.equal((await bot.runner.healthNow()).ok, true);
});

test("a refused grant still tells the bot's person it has no access (SUPA-465)", async () => {
  const bot = fake({ start: () => ({ skip: "no grant" }) });
  await deliver(bot.runner);
  await bot.runner.alarm();
  await bot.settle();
  assert.deepEqual(bot.alerts().map((each) => each.body.why), ["no access"]);
});
