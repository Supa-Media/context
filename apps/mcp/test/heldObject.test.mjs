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

test("an alarm step that computes and then waits is named itself, not the step before it", async () => {
  const { held, lines, pass, settled } = bench();
  held.began(); // A call waiting on something else throughout.
  held.began({ isAlarm: true });
  held.step("tex");
  await settled(); // tex waits, having computed nothing.
  pass(300);
  held.step("grepindex"); // tex resumed at this clock and ended, so it is named too.
  pass(2_000);
  await settled();
  assert.deepEqual(lines.map(({ op, steps, heldMs, earlierMs, othersOpen }) => ({ op, steps, heldMs, earlierMs, othersOpen })), [{ op: "alarm", steps: ["tex", "grepindex"], heldMs: 2_000, earlierMs: 300, othersOpen: 1 }]);
});

test("steps with no wait between them are all named, and an alarm that waited names only the step that resumed", async () => {
  const { held, lines, pass, settled } = bench();
  const alarm = held.began({ isAlarm: true });
  for (const name of ["mirror", "tex", "stalls"]) held.step(name);
  pass(1_200);
  await settled();
  held.ended("alarm", "alarm", alarm, 0);
  pass(1_100);
  await settled();
  assert.deepEqual(lines.map(({ steps, heldMs, othersOpen }) => [steps, heldMs, othersOpen]), [[["mirror", "tex", "stalls"], 1_200, 0], [["stalls"], 1_100, 0]]);
});

test("a log, a workspace id or a timer that fails never fails the call, nor is left unhandled", async () => {
  const unhandled = [];
  const seen = (error) => unhandled.push(error);
  process.on("unhandledRejection", seen);
  try {
    const fail = () => {
      throw new Error("no");
    };
    const kept = [];
    for (const broken of [{ log: fail }, { workspaceId: fail }, { later: fail }]) {
      let clock = 0;
      const held = heldObject({ later: (work) => kept.push(work), workspaceId: () => "ws_1", now: () => clock, log() {}, ...broken });
      held.ended("ws.grep", "gateway", held.began(), 1);
      held.step("tex");
      clock += 5_000;
    }
    await Promise.all(kept);
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", seen);
  }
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

/** The real object, on a clock moved by hand, and the held lines it logs. */
function realObject(t) {
  const { sql, transact } = durableSqlite();
  const work = [];
  const state = {
    id: { toString: () => "object-id-1" },
    storage: { sql, transactionSync: transact, getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
    waitUntil: (promise) => work.push(promise),
  };
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);
  const logged = [];
  t.mock.method(console, "log", (line) => logged.push(String(line)));
  const object = new WorkspaceStore(state, {});
  const call = (op, body) => object.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: "ws_1", ...body }) }));
  const lines = () => logged.filter((line) => line.includes("workspace_object_held")).map((line) => JSON.parse(line));
  return { object, call, lines, pass: (ms) => (clock += ms), settled: () => Promise.all(work) };
}

test("the workspace object logs the op, the workspace and nothing the call carried", async (t) => {
  const { call, lines, pass, settled } = realObject(t);
  await call("ws.open", { userId: "user_a" });
  await settled();
  await call("ws.rows.lookup", { paths: ["plans/secret plan.md"], scope: "team", userId: "user_a" });
  pass(1_500);
  await settled();
  const held = lines();
  assert.equal(held.length, 1, JSON.stringify(held));
  assert.deepEqual([held[0].op, held[0].caller, held[0].workspaceId, held[0].heldMs, held[0].objectCalls], ["ws.rows.lookup", "gateway", "ws_1", 1_500, 2]);
  assert.doesNotMatch(JSON.stringify(held), /secret|plans|user_a/);
  assert.deepEqual(Object.keys(held[0]).sort(), ["caller", "earlierMs", "event", "heldMs", "objectAgeMs", "objectCalls", "op", "othersOpen", "rowsRead", "workspaceId"]);
});

for (const kind of ["grepindex", "index", "routines"]) {
  test(`the object's alarm names ${kind} when that step computes and then waits`, async (t) => {
    const { object, call, lines, pass, settled } = realObject(t);
    await call("ws.open", { userId: "user_a" });
    const store = object.store;
    store.due.isDue = (each) => each === kind;
    const heavy = async () => {
      pass(2_000);
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { read: 0, written: 0 };
    };
    if (kind === "grepindex") store.grepBuild = { moved: () => false, run: heavy };
    else if (kind === "index") store.indexBuild.run = heavy;
    else store.areaRoutines.run = heavy;
    await object.alarm();
    await settled();
    assert.deepEqual(lines().map(({ op, steps, heldMs, othersOpen, objectCalls }) => [op, steps.at(-1), heldMs, othersOpen, objectCalls]), [["alarm", kind, 2_000, 0, 2]]);
  });
}

test("a socket's message is a call of its own", async (t) => {
  const { object, call, lines, pass, settled } = realObject(t);
  await call("ws.open", { userId: "user_a" });
  await object.webSocketMessage({ deserializeAttachment: () => null, serializeAttachment() {}, send() {}, close() {} }, "{}").catch(() => {});
  pass(1_000);
  await settled();
  assert.deepEqual(lines().map(({ op, caller, objectCalls, othersOpen }) => [op, caller, objectCalls, othersOpen]), [["frame", "socket", 2, 0]]);
});
