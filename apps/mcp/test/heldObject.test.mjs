// A workspace object held for a second or more writes one log line naming the call that held it. An object's clock
// stands still while it computes, so these tests move the clock by hand: only between one thing the object runs and
// the next, as Cloudflare does.
// Sabotage, each fails a test here: settle at the call's own end instead of from its timer; drop `read()` from `began`;
// log from `read` rather than from the timer; drop `this.held.ended` from `workspaceStore.js` `costed`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { HELD_MS, heldObject } from "../src/observability/heldObject.js";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { durableSqlite } from "./durableSqlite.mjs";

function bench() {
  let clock = 1_000_000;
  const lines = [];
  const work = [];
  const held = heldObject({ later: (promise) => work.push(promise), workspaceId: () => "ws_1", now: () => clock, log: (line) => lines.push(JSON.parse(line)) });
  return { held, lines, pass: (ms) => (clock += ms), settled: () => Promise.all(work) };
}

test("a call that computed for over a second is named once its timer runs", async () => {
  const { held, lines, pass, settled } = bench();
  const began = held.began();
  pass(40); // Its body arrives: the last wait it has.
  held.ended("ws.grep", "gateway", began, 812);
  assert.deepEqual(lines, [], "the call itself cannot know: its clock has not moved");
  pass(2_070);
  await settled();
  assert.deepEqual(lines, [
    { event: "workspace_object_held", op: "ws.grep", caller: "gateway", earlierMs: 40, rowsRead: 812, othersOpen: 0, objectAgeMs: 40, objectCalls: 1, workspaceId: "ws_1", heldMs: 2_070 },
  ]);
});

test("calls that queued behind it are not added to its time, and are not named", async () => {
  const { held, lines, pass, settled } = bench();
  const heavy = held.began();
  held.ended("ws.search.build", "gateway", heavy, 5);
  pass(1_400);
  // Twenty queued calls run before the heavy call's timer does.
  for (let i = 0; i < 20; i += 1) {
    const queued = held.began();
    pass(90);
    held.ended("ws.rows.lookup", "convex", queued, 1);
  }
  await settled();
  assert.deepEqual(lines.map(({ op, heldMs }) => [op, heldMs]), [["ws.search.build", 1_400]]);
});

test("a call that only waited is not logged, nor is one just under a second", async () => {
  const { held, lines, pass, settled } = bench();
  const waited = held.began();
  pass(30_000);
  held.ended("ws.meaning.build", "gateway", waited, 0);
  await settled();
  held.ended("ws.grep", "gateway", held.began(), 0);
  pass(HELD_MS - 1);
  await settled();
  assert.deepEqual(lines, []);
});

test("idle time is never taken for a held object, even where the call's timer was lost", async () => {
  const lost = bench();
  // The runtime dropped the timer with its request.
  const setTimeoutWas = globalThis.setTimeout;
  globalThis.setTimeout = () => 0;
  try {
    lost.held.ended("get", "gateway", lost.held.began(), 1);
  } finally {
    globalThis.setTimeout = setTimeoutWas;
  }
  lost.pass(60_000);
  lost.held.ended("get", "gateway", lost.held.began(), 1);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(lost.lines, []);
});

test("a call still open is counted, and an alarm names the steps it ran without a wait", async () => {
  const { held, lines, pass, settled } = bench();
  held.began(); // A call waiting on something else throughout.
  const alarm = held.began();
  held.ended("alarm.mirror", "alarm", alarm, 1);
  pass(300);
  held.ended("alarm.tex", "alarm", alarm, 2);
  held.ended("alarm.stalls", "alarm", alarm, 3);
  held.ended("alarm", "alarm", alarm, 0);
  pass(1_200);
  await settled();
  assert.equal(lines.length, 1);
  assert.deepEqual([lines[0].op, lines[0].steps, lines[0].othersOpen, lines[0].heldMs], ["alarm", ["tex", "stalls"], 1, 1_200]);
});

test("a burst of heavy calls writes at most one line for each second held", async () => {
  const { held, lines, pass, settled } = bench();
  for (let i = 0; i < 300; i += 1) {
    held.ended("ws.grep", "gateway", held.began(), 1);
    pass(i % 3 === 0 ? 1_000 : 10);
  }
  await settled();
  assert.equal(lines.length, 100);
  assert.ok(lines.reduce((sum, line) => sum + line.heldMs, 0) <= 102_000);
});

test("the workspace object logs the op, the workspace and nothing the call carried", async (t) => {
  const { sql, transact } = durableSqlite();
  const work = [];
  const state = {
    id: { toString: () => "object-id-1" },
    storage: { sql, transactionSync: transact, getAlarm: async () => null, setAlarm: async () => {} },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
    waitUntil: (promise) => work.push(promise),
  };
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(line));
  const object = new WorkspaceStore(state, {});
  const call = (op, body) => object.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: "ws_1", ...body }) }));
  await call("ws.open", { userId: "user_a" });
  await Promise.all(work);
  await call("ws.rows.lookup", { paths: ["plans/secret plan.md"], scope: "team", userId: "user_a" });
  clock += 1_500;
  await Promise.all(work);
  const held = lines.filter((line) => String(line).includes("workspace_object_held")).map((line) => JSON.parse(line));
  assert.equal(held.length, 1, JSON.stringify(lines));
  assert.deepEqual([held[0].op, held[0].caller, held[0].workspaceId, held[0].heldMs, held[0].objectCalls], ["ws.rows.lookup", "gateway", "ws_1", 1_500, 2]);
  assert.doesNotMatch(JSON.stringify(held), /secret|plans|user_a/);
  assert.deepEqual(Object.keys(held[0]).sort(), ["caller", "earlierMs", "event", "heldMs", "objectAgeMs", "objectCalls", "op", "othersOpen", "rowsRead", "workspaceId"]);
});
