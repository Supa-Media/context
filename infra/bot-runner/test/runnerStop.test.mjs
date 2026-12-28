/**
 * bot_run stop: the runner's Durable Object stop, driven with a fake storage, container and gateway
 * (`cloudflare:workers` stubbed below). Fake values throughout.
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
const { neverReached } = await import("../src/coordinatorPlan.mjs");
const { errorOf } = await import("../src/ledger.js");
const { measured, tallyWith } = await import("../src/usage.js");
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
    start(options) {
      this.startOptions = options;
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
    container,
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
test("stop destroys the container of the run going now, keeps the queue and workspace, and polls at once", async () => {
  const bot = fake();
  bot.data.set("state", "running");
  bot.data.set("run", { startedAt: Date.now(), model: "m" });
  bot.data.set("queue", [{ type: "mail", note: "a/mail/ada.md" }]);
  bot.data.set("workspace", { snapshot: { id: "snap" }, image: "img", at: 1 });
  bot.container.running = true;
  let destroyed = 0;
  const destroy = bot.container.destroy;
  bot.container.destroy = async function () { destroyed++; return destroy.call(this); };
  const before = Date.now();
  assert.deepEqual(await bot.runner.stop(), { ok: true, stopped: true, state: "running" });
  assert.equal(destroyed, 1);
  assert.equal(bot.container.running, false);
  assert.ok(bot.alarm() >= before && bot.alarm() <= Date.now(), "the next poll runs now");
  assert.equal(bot.data.get("queue").length, 1, "queued mail is kept for the next run");
  assert.deepEqual(bot.data.get("workspace"), { snapshot: { id: "snap" }, image: "img", at: 1 }, "unlike reset, the kept workspace stays");
});

test("a timed wake for work it already has starts an idle bot, and is dropped by one that is busy or has mail queued", async () => {
  const item = { type: "work", unified: "1" };
  const idle = fake();
  await idle.runner.deliver({ ...WHO, item, urgent: false, batchMinutes: 1 });
  assert.equal(idle.data.get("state"), "waiting");
  assert.deepEqual(idle.data.get("queue").map((each) => each.type), ["work"]);
  assert.ok(idle.alarm() <= Date.now() + 60_000, "within a minute");
  await idle.runner.deliver({ ...WHO, item, urgent: false, batchMinutes: 1 });
  assert.equal(idle.data.get("queue").length, 1);
  for (const state of ["running", "paused", "waiting"]) {
    const busy = fake();
    busy.data.set("state", state);
    assert.deepEqual(await busy.runner.deliver({ ...WHO, item, urgent: false, batchMinutes: 1 }), { ok: true });
    assert.equal(busy.data.get("queue"), undefined, state);
    assert.equal(busy.data.get("state"), state);
  }
});

test("stop with no run going changes nothing", async () => {
  const bot = fake();
  bot.data.set("state", "waiting");
  bot.data.set("queue", [{ type: "mail", note: "a/mail/ada.md" }]);
  bot.setAlarm(123);
  assert.deepEqual(await bot.runner.stop(), { ok: true, stopped: false, state: "waiting" });
  assert.equal(bot.alarm(), 123);
  assert.equal(bot.data.get("queue").length, 1);
});

test("a stopped run is not a crash: no failure, no backup, no counted retry; a box that died by itself is", async () => {
  for (const stopped of [true, false]) {
    const bot = fake();
    bot.data.set("who", WHO);
    bot.data.set("state", "running");
    bot.data.set("run", { startedAt: Date.now(), secretsAt: Date.now(), model: "claude-opus-5-6", harness: "claude-code", backup: true, unified: true, asks: [] });
    bot.data.set("failStreak", 1);
    bot.data.set("continuations", 2);
    bot.container.running = true;
    if (stopped) await bot.runner.stop();
    else bot.container.running = false;
    await bot.runner.alarm();
    await bot.settle();
    assert.notEqual(bot.data.get("state"), "running", "the run ended");
    assert.equal(bot.data.get("fallbackUntil") > Date.now(), !stopped, stopped ? "stopped" : "died");
    assert.equal(bot.data.get("failStreak"), 1, "a stop adds no failure, and a death hands the bot to its backup instead");
    assert.equal(bot.data.get("continuations"), stopped ? 0 : 3);
    assert.equal(bot.data.get("lastError") ?? null, stopped ? null : "The run's container stopped before the run finished.");
    assert.equal(bot.data.get("queue").length, 1, "what it left is looked at again");
  }
  // Without a backup a death is a failure of the bot; a stop still is not.
  for (const stopped of [true, false]) {
    const bot = fake();
    bot.data.set("who", WHO);
    bot.data.set("state", "running");
    bot.data.set("run", { startedAt: Date.now(), secretsAt: Date.now(), model: "claude-opus-5-6", harness: "claude-code", unified: true, asks: [] });
    bot.container.running = true;
    if (stopped) await bot.runner.stop();
    else bot.container.running = false;
    await bot.runner.alarm();
    await bot.settle();
    assert.equal(bot.data.get("failStreak"), stopped ? 0 : 1);
  }
});

test("a run's sign-in that fails is named as resting on the next start, and its refresh names it", async () => {
  const bot = fake({ start: () => ({ run: { model: "test", env: { INBOX_BOT: "other", UNIFIED_INBOX: "0" }, step: "claude-code/account-1", more: true } }) });
  bot.runner.ctx.container.exec = async () => ({ exitCode: Promise.resolve(0) });
  bot.data.set("who", WHO);
  bot.data.set("state", "waiting");
  bot.data.set("queue", [{ type: "doc", unified: "1", thread: "lifecycle:build", version: "1", urgency: "urgent" }]);
  await bot.runner.alarm();
  assert.equal(bot.calls.find((c) => c.path === "/runner/start").body.resting, undefined);
  assert.equal(bot.data.get("run").step, "claude-code/account-1");
  await bot.runner.refreshCredentials(bot.data.get("run"));
  assert.equal(bot.calls.filter((c) => c.path === "/runner/start")[1].body.step, "claude-code/account-1");
  // The container stops before the run finished: a failure.
  bot.container.running = false;
  await bot.runner.alarm();
  await bot.settle();
  bot.setAlarm(Date.now());
  await bot.runner.alarm();
  const last = bot.calls.filter((c) => c.path === "/runner/start").at(-1).body;
  assert.deepEqual([last.resting, last.step, last.fallback], [["claude-code/account-1"], undefined, undefined]);
  await bot.settle();
});

test("after a coordinator that never reached its tools, the next run is an ordinary main session on the same model", async () => {
  const run = { startedAt: 1, coordinator: true };
  assert.equal(neverReached(run, { subtype: "error_no_tools" }), true);
  assert.equal(neverReached({ startedAt: 1 }, { subtype: "error_no_tools" }), false);
  assert.equal(neverReached(run, { subtype: "error_during_execution" }), false);
  assert.match(errorOf(1, { subtype: "error_no_tools", is_error: true }), /could not reach its tools/);
});

test("a stopped run is charged for the answers it had, once, and any run for its result or its answers, whichever is more", async () => {
  const tokens = { fresh: 100_000, cacheWrite: 0, cacheRead: 0, output: 10_000 };
  const spent = async (countId, told) => {
    const bot = fake();
    Object.entries({ who: WHO, state: "running", run: { startedAt: Date.now() - 60_000, countId, model: "claude-haiku-5-5", harness: "claude-code", asks: [], unified: true }, queue: [] }).forEach(([key, value]) => bot.data.set(key, value));
    bot.container.running = true;
    for (const run of told) await bot.runner.answered({ run, model: "claude-haiku-5-5", tokens });
    await bot.runner.stop();
    await bot.runner.alarm();
    // Late, for a run that has ended: it changes nothing.
    await bot.runner.answered({ run: "c1", model: "claude-haiku-5-5", tokens });
    return bot.data.get("ledger");
  };
  const none = await spent("c1", []);
  const one = await spent("c1", ["c1"]);
  const two = await spent("c1", ["c1", "c1"]);
  assert.equal(none.spentUsd, 0);
  assert.ok(one.spentUsd > 0);
  assert.equal(two.spentUsd, 2 * one.spentUsd);
  assert.equal(two.tokensOut, 20_000);
  assert.equal((await spent("c1", ["other"])).spentUsd, 0, "another run's answers are never charged to this one");
  const run = { countId: "c1", model: "claude-haiku-5-5", coordinator: true };
  const tally = tallyWith(null, "c1", { model: "somebody/unlisted", tokens });
  const part = { usage: { input_tokens: 7 }, usageByModel: { "": { input_tokens: 7 } } };
  assert.equal(measured(run, part, tally).usage.output_tokens, 10_000, "a run out of time wrote a result without the helpers it cut off");
  const whole = { usage: { output_tokens: 90_000 }, usageByModel: { "": { output_tokens: 90_000 } } };
  assert.equal(measured(run, whole, tally), whole, "a result with more in it stands");
  assert.equal(tallyWith(tally, "c2", { model: "", tokens }).models[""].output_tokens, 10_000, "the next run starts from nothing");
  assert.deepEqual(measured({ countId: "c2" }, {}, tally), {});
  assert.deepEqual(measured({}, {}, undefined), {});
  const both = measured(run, {}, tallyWith(tally, "c1", { model: "claude-haiku-5-5-20261001", tokens }));
  assert.deepEqual(Object.keys(both.usageByModel), ["", "claude-haiku-5-5"], "a coordinator's helpers are priced on their own model");
  assert.equal(both.usage.output_tokens, 20_000);
});
