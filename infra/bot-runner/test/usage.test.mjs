/**
 * A run's tokens by sign-in and model (SUPA-458): the split and hit rate, the days kept past midnight, and the wiring
 * from a finished run to `run_end` and `status`. Fake storage, container and gateway, and fake values throughout.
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
const { default: botRunner } = await import("../../../packages/shared/src/botRunner.cjs");
const { KEPT_DAYS, accountOf, hitRate, keepUsage, runUsage, wokenBy } = await import("../src/usage.js");

const YESTERDAY = botRunner.spendDay(Date.now() - 86_400_000);
const RUN = { model: "claude-opus-5-6", harness: "claude-code", step: "claude-code/account-2", accountLabel: "team", coordinator: true };
const usage = (fresh, write, read, out) => ({ input_tokens: fresh, cache_creation_input_tokens: write, cache_read_input_tokens: read, output_tokens: out });
const RESULT = { usage: usage(30, 300, 2670, 60), usageByModel: { "claude-opus-5-6": usage(10, 90, 900, 20), "claude-sonnet-5-6": usage(20, 210, 1770, 40) } };

test("a run's tokens are split, with the share of its input read from cache, in total and by model", () => {
  const seen = runUsage(RUN, RESULT);
  assert.deepEqual([seen.fresh, seen.cacheWrite, seen.cacheRead, seen.output, seen.hitRate], [30, 300, 2670, 60, 0.89]);
  assert.deepEqual(seen.models.map((row) => [row.model, row.cacheRead, row.hitRate]), [["claude-opus-5-6", 900, 0.9], ["claude-sonnet-5-6", 1770, 0.885]]);
  // Usage no model claims is the run's own; a run that read nothing has no rate.
  assert.deepEqual(runUsage(RUN, { usageByModel: { "": usage(1, 0, 9, 1) } }).models.map((row) => row.model), ["claude-opus-5-6"]);
  assert.deepEqual(runUsage(RUN, { usage: usage(1, 0, 9, 1) }).cacheRead, 9);
  assert.deepEqual(runUsage(RUN, {}), { fresh: 0, cacheWrite: 0, cacheRead: 0, output: 0, hitRate: null, models: [] });
  assert.equal(hitRate({ fresh: 0, cacheWrite: 0, cacheRead: 0 }), null);
});

test("the sign-in is its label, else its slot, and never something shaped like an email", () => {
  assert.deepEqual(accountOf(RUN), { account: "team", slot: "claude-code/account-2" });
  assert.equal(accountOf({ ...RUN, accountLabel: null }).account, "claude-code/account-2");
  assert.equal(accountOf({ ...RUN, accountLabel: "ada@example.test" }).account, "claude-code/account-2");
  assert.deepEqual(accountOf({}), { account: "unknown", slot: null });
});

test("days are added up by sign-in and model, kept past midnight, and the oldest go", () => {
  let days = keepUsage(null, "2026-12-24", RUN, runUsage(RUN, RESULT));
  days = keepUsage(days, "2026-12-24", RUN, runUsage(RUN, RESULT));
  days = keepUsage(days, "2026-12-25", { ...RUN, step: "claude-code/account-1", accountLabel: null }, runUsage(RUN, RESULT));
  assert.deepEqual(days["2026-12-24"].map((row) => [row.account, row.model, row.runs, row.cacheRead]), [["team", "claude-opus-5-6", 2, 1800], ["team", "claude-sonnet-5-6", 2, 3540]]);
  assert.equal(days["2026-12-25"][0].account, "claude-code/account-1");
  for (let day = 1; day <= KEPT_DAYS; day += 1) days = keepUsage(days, `2027-01-${String(day).padStart(2, "0")}`, RUN, runUsage(RUN, RESULT));
  assert.equal(Object.keys(days).length, KEPT_DAYS);
  assert.equal("2026-12-25" in days, false);
});

test("what woke a run is counted by kind, never by its words", () => {
  assert.deepEqual(wokenBy([{ type: "mail", note: "a.md" }, { type: "mail" }, { type: "work" }, { type: "A line of mail" }, null]), { mail: 2, work: 1, other: 2 });
});

const FAKE_NAMES = ["ada@example.test", `ghp_${"F".repeat(36)}`];

test("a model name the box made up is counted as other, and a dated id as its model", () => {
  const seen = runUsage(RUN, { usageByModel: { [FAKE_NAMES[0]]: usage(1, 0, 0, 0), [FAKE_NAMES[1]]: usage(2, 0, 0, 0), "claude-sonnet-5-6-20261001": usage(4, 0, 0, 0) } });
  assert.deepEqual(seen.models.map((row) => [row.model, row.fresh]), [["other", 3], ["claude-sonnet-5-6", 4]]);
  assert.equal(seen.fresh, 7);
});

test("a day older than two weeks goes, however few days have a run", () => {
  const days = keepUsage({ "2026-12-11": [], "2026-12-12": [] }, "2026-12-25", RUN, runUsage(RUN, RESULT));
  assert.deepEqual(Object.keys(days), ["2026-12-12", "2026-12-25"]);
  assert.equal(keepUsage({ "2026-12-25": "junk" }, "2026-12-25", RUN, runUsage(RUN, RESULT))["2026-12-25"].length, 2);
});

/** One finished run through a real `BotRunner`; `fail` answers for a storage read in the given key's place. */
async function finish(t, { result = RESULT, fail = {}, days = { [YESTERDAY]: [] } } = {}) {
  const data = new Map(Object.entries({ who: { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" }, state: "running", usageDays: days,
    run: { ...RUN, startedAt: Date.now() - 60_000, secretsAt: Date.now(), unified: true, asks: [{ type: "work", unified: "1" }] } }));
  const waits = [];
  const storage = {
    get: async (key) => (Object.hasOwn(fail, key) ? fail[key]() : structuredClone(data.get(key))),
    put: async (key, value) => { for (const [k, v] of typeof key === "object" ? Object.entries(key) : [[key, value]]) data.set(k, structuredClone(v)); },
    delete: async (key) => data.delete(key), getAlarm: async () => null, setAlarm: async () => undefined,
  };
  const answerOf = (text) => (text.includes("/exit 2>/dev/null") ? "0" : text.includes("usageByModel") ? JSON.stringify({ ...result, subtype: "success", modelExit: 0 }) : "");
  const container = {
    running: true, setInactivityTimeout: async () => undefined, destroy: async function () { this.running = false; },
    exec: async (command) => ({ exitCode: Promise.resolve(0), output: async () => ({ stdout: new TextEncoder().encode(answerOf(command.join(" "))), exitCode: 0 }) }),
  };
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(typeof line === "string" ? JSON.parse(line) : line));
  const runner = new BotRunner({ storage, container, waitUntil: (work) => waits.push(work), blockConcurrencyWhile: (work) => work() }, { GATEWAY: { fetch: async () => Response.json({ ok: true }) } });
  await runner.alarm();
  while (waits.length > 0) await waits.shift();
  return { runner, data, end: lines.find((line) => line.event === "run_end") };
}

test("a made-up model name reaches neither run_end nor status", async (t) => {
  const result = { usage: usage(3, 0, 0, 0), usageByModel: Object.fromEntries(FAKE_NAMES.map((name) => [name, usage(1, 0, 0, 0)])) };
  const { runner, end } = await finish(t, { result });
  const said = JSON.stringify([end, await runner.status()]);
  for (const name of FAKE_NAMES) assert.equal(said.includes(name), false);
  assert.equal(end.models[0].model, "other");
});

for (const [how, read] of [["throws", async () => { throw new Error("read failed"); }], ["never answers", () => new Promise(() => {})]]) {
  test(`a read of the kept days that ${how} still ends the run, and leaves them as they were`, async (t) => {
    const days = { [YESTERDAY]: [] };
    const { data, end } = await finish(t, { fail: { usageDays: read }, days });
    assert.equal(end.cacheRead, 2670);
    assert.equal(data.get("state"), "idle");
    assert.equal(data.has("run"), false);
    assert.deepEqual(data.get("usageDays"), days);
  });
}

test("a finished run logs its tokens and sign-in, and status still has them the next day", async (t) => {
  const data = new Map(Object.entries({ who: { workspaceId: "ws_1", bot: "ledger", owner: "@nora", botName: "Ledger" }, state: "running", usageDays: { "2020-01-01": [], [YESTERDAY]: [{ account: "team", slot: null, model: "m", runs: 1 }] },
    run: { ...RUN, startedAt: Date.now() - 60_000, secretsAt: Date.now(), unified: true, asks: [{ type: "work", unified: "1" }] } }));
  const waits = [];
  const storage = {
    get: async (key) => structuredClone(data.get(key)),
    put: async (key, value) => { for (const [k, v] of typeof key === "object" ? Object.entries(key) : [[key, value]]) data.set(k, structuredClone(v)); },
    delete: async (key) => data.delete(key), getAlarm: async () => null, setAlarm: async () => undefined,
  };
  const answerOf = (text) => (text.includes("/exit 2>/dev/null") ? "0" : text.includes("usageByModel") ? JSON.stringify({ ...RESULT, subtype: "success", modelExit: 0 }) : "");
  const container = {
    running: true, setInactivityTimeout: async () => undefined, destroy: async function () { this.running = false; },
    exec: async (command) => ({ exitCode: Promise.resolve(0), output: async () => ({ stdout: new TextEncoder().encode(answerOf(command.join(" "))), exitCode: 0 }) }),
  };
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(typeof line === "string" ? JSON.parse(line) : line));
  const runner = new BotRunner({ storage, container, waitUntil: (work) => waits.push(work), blockConcurrencyWhile: (work) => work() }, { GATEWAY: { fetch: async () => Response.json({ ok: true }) } });
  await runner.alarm();
  while (waits.length > 0) await waits.shift();
  const end = lines.find((line) => line.event === "run_end");
  assert.deepEqual([end.bot, end.account, end.slot, end.cacheRead, end.hitRate, end.models.length], ["ledger", "team", "claude-code/account-2", 2670, 0.89, 2]);
  assert.deepEqual(end.wokenBy, { work: 1 });
  assert.ok(end.seconds >= 60);
  const { usageDays } = await runner.status();
  assert.ok(YESTERDAY in usageDays, "an earlier day is kept");
  assert.equal(Object.keys(usageDays).length, 2);
});
