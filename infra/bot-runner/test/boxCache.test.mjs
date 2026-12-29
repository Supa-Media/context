import test from "node:test";
import assert from "node:assert/strict";
import { openCache, cacheStep, guarded } from "../src/boxCache.js";
import { countOf } from "../src/answerCount.js";
import { egressPlan } from "../src/egressPlan.js";

const who = { workspaceId: "ws_x", bot: "ledger", owner: "@nora" };
const setup = async (part = "turn") => {
  const store = new Map();
  const storage = {
    get: key => structuredClone(store.get(key)), put: (key, value) => store.set(key, structuredClone(value)),
    list: ({ prefix, limit }) => new Map([...store].filter(([key]) => key.startsWith(prefix)).slice(0, limit)),
    delete: key => (Array.isArray(key) ? key : [key]).forEach(id => store.delete(id)),
    transaction: fn => fn(storage),
  };
  const count = countOf(who, { countId: "r", model: "deepseek-flash", agentCacheFloor: "50" }, part);
  await openCache(storage, count);
  const names = new Set();
  let asked = 0;
  const box = name => { names.add(name); return { cacheStep: input => cacheStep(storage, input) }; };
  async function ask(thread, cached, codex = false) {
    const request = new Request("https://example.invalid/messages", { method: "POST", headers:
      codex ? { session_id: thread } : thread ? { "x-context-work": thread } : {} });
    const usage = codex ? { input_tokens: 100000, input_tokens_details: { cached_tokens: cached } }
      : { input_tokens: 100000, cache_read_input_tokens: cached };
    const line = "data: " + JSON.stringify({ model: "test", usage }) + "\n\n";
    const result = await guarded(request, { count, codexAccount: codex }, box, () => {
      asked++;
      return new Response(line);
    }, { later() {}, tell: async () => true });
    const text = await result.text();
    if (result.ok) assert.equal(text, line);
    return result.status;
  }
  return { ask, names, calls: () => asked, storage };
};

test("box admission stops only the offending thread after fifteen measured calls, never on missing counters", async () => {
  const w = await setup();
  for (let i = 0; i < 20; i++) assert.equal(await w.ask("t-1", undefined), 200);
  for (let i = 0; i < 15; i++) assert.equal(await w.ask("t-1 first", 0), 200);
  assert.equal(await w.ask("t-1 second", 0), 403);
  assert.equal(w.calls(), 35);
  assert.equal(await w.ask("t-2", 0), 200);
  for (let i = 0; i < 15; i++) assert.equal(await w.ask("", 0), 200);
  assert.equal(await w.ask("", 0), 403);
  assert.equal(await w.ask("t-2", 0), 200);
  assert.deepEqual([...w.names], ["ws_x:ledger"]);
});

test("an opted-in Tex helper box keeps Codex sessions separate and leaves the billing path alone", async () => {
  const w = await setup("helper");
  for (let i = 0; i < 15; i++) assert.equal(await w.ask("abc", 0, true), 200);
  assert.equal(await w.ask("abc", 0, true), 403);
  assert.equal(await w.ask("xyz", 0, true), 200);
  assert.deepEqual([...w.names], ["tex:ws_x:ledger"]);
  const secret = { host: "chatgpt.com", header: "authorization", value: "test", codexAccount: "one", route: "us" };
  const run = { countId: "r", secrets: [secret] };
  assert.equal(egressPlan(run, countOf(who, run)).intercepts[0].props.count, undefined);
  assert.equal(egressPlan(run, countOf(who, { ...run, agentCacheFloor: 50 })).intercepts[0].props.count.agentCacheFloor, 50);
});

test("new box generations ignore late reports and keep rolling windows separate", async () => {
  const { storage } = await setup();
  const measured = { fresh: 100000, cacheRead: 0, cacheWrite: 0 };
  const cold = { run: "r", scope: "r:t-1", tokens: measured };
  for (let i = 0; i < 14; i++) assert.equal(await cacheStep(storage, cold), null);
  await openCache(storage, { run: "new", agentCacheFloor: 50 });
  assert.equal(await cacheStep(storage, cold), null);
  assert.equal(await cacheStep(storage, { ...cold, run: "new", scope: "new:t-1" }), null);
});

test("a restart retains the hard stop, unnamed helper data never stops other threads", async () => {
  const w = await setup("helper");
  for (const [id, codex] of [["", true], ["", false], ["bad header", false]]) {
    for (let i = 0; i < 18; i++) assert.equal(await w.ask(id, 0, codex), 200);
  }
  for (let i = 0; i < 15; i++) assert.equal(await w.ask("t-8", 0), 200);
  await openCache(w.storage, { run: "r", agentCacheFloor: 50 });
  assert.equal(await w.ask("t-8", 0), 403);
  assert.equal(await w.ask("t-9", 0), 200);
});

test("later scopes are still monitored and a disabled replacement ignores late replies", async () => {
  const { storage } = await setup();
  const tokens = { fresh: 100000, cacheRead: 0, cacheWrite: 0 };
  for (let i = 1; i < 210; i++) await cacheStep(storage, { run: "r", scope: "r:t-" + i, tokens });
  const cold = { run: "r", scope: "r:t-209", tokens };
  for (let i = 1; i < 15; i++) await cacheStep(storage, cold);
  assert.equal((await cacheStep(storage, cold)).calls, 15);
  await openCache(storage, { run: "disabled" });
  assert.equal(await cacheStep(storage, cold), null);
});

test("failed cache storage does not stop a box or lose its paid receipt", async () => {
  const failure = async () => { throw new Error("unavailable"); };
  const count = countOf(who, { countId: "r", model: "deepseek-flash", agentCacheFloor: 50 });
  await openCache({ get: failure }, count);
  const told = [], kept = [];
  const request = new Request("https://example.invalid/messages", { method: "POST" });
  const line = JSON.stringify({ model: "test", usage: { input_tokens: 20000, cache_read_input_tokens: 0 } });
  const response = await guarded(request, { count }, () => ({ cacheStep: failure }), () => new Response(line),
    { later() {}, tell: async report => !!told.push(report), keep: async answer => kept.push(answer) });
  assert.equal(await response.text(), line);
  assert.deepEqual([told.length, kept.length], [1, 1]);
  assert.equal(countOf(who, { countId: "r", agentCacheFloor: "bad" }).agentCacheFloor, undefined);
});

test("a cache stop cannot turn into a usage-limit retry from earlier report text", async () => {
  const { outcomeOf } = await import("../src/texHelperScripts.js");
  const outcome = outcomeOf({ status: "failed", reason: "cache-stop", report: "previously hit your weekly limit" });
  assert.equal(outcome.reason, "cache-stop");
  assert.equal(outcome.retry, false);
});
