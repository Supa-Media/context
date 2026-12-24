// The grep index built and kept in the live workspace object (src/workspaceStore/indexBuild.js `grepIndexBuilder`,
// src/workspaceStore.js): what starts a build, how saves are gathered, what a restart or a failure does, that "off"
// leaves nothing behind, and that a build's rows are counted apart from every other call's.
//
// Sabotage record (temporary local edits, reverted, 2026-12-24): each named above its test.
import { test } from "node:test";
import assert from "node:assert/strict";

import { durableSqlite } from "./durableSqlite.mjs";
import { WorkspaceStore } from "../src/workspaceStore.js";
import { HOMES } from "../src/workspaceStore/api.js";
import { changeLog, dropChangeLog } from "../src/workspaceStore/changeLog.js";
import { FRESH_NOTES } from "../src/workspaceStore/grepIndex.js";
import { BACKOFF_MS, GAP_MS, GREP_SAVES, GREP_SAVES_MS, GREP_SLICES, grepIndexMode } from "../src/workspaceStore/indexBuild.js";

const ID = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] };
const grepTables = (sql) => sql.exec("SELECT name FROM sqlite_master WHERE name LIKE 'ws\\_grep%' ESCAPE '\\'").toArray().map((row) => row.name);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** One object over `disk`; a second one over the same disk is the first evicted and woken again. */
function object(t, { disk = durableSqlite(), mode = "build", clock = { at: 1_000_000 }, points = [] } = {}) {
  t.mock.method(Date, "now", () => clock.at);
  const alarms = [];
  const state = {
    id: { toString: () => "object-id-grep" },
    storage: { sql: disk.sql, transactionSync: disk.transact, getAlarm: async () => alarms.at(-1) ?? null, setAlarm: async (at) => void alarms.push(at), deleteAlarm: async () => void alarms.push(null), sync: async () => {} },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
    waitUntil() {},
  };
  const env = { CONTEXT_GREP_INDEX: mode, CALL_COUNTS: { writeDataPoint: (point) => points.push(point) } };
  const held = new WorkspaceStore(state, env);
  const store = held.ready();
  const call = async (op, fields = {}) => {
    const response = await held.fetch(new Request("https://workspace-store.internal/", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: "ws-1", ...fields }) }));
    await settle();
    return await response.json();
  };
  let version = 10;
  return {
    disk,
    clock,
    points,
    alarms,
    held,
    store,
    call,
    pending: () => changeLog(disk.sql, "ws_grep").pending(),
    grep: () => call("ws.grep", { scope: "private", groups: [], pattern: "needle" }),
    row: (n) => store.rows.put([{ id: `n${n}`, noteId: ID(n), path: `projects/note-${n}.md`, kind: "file", uploaded: 1, at: (version += 1), gone: false }]),
    save: async (n, text) => {
      const response = await held.fetch(new Request("https://workspace-store.internal/", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "put", key: `notes/${ID(n)}.md` })) }, body: text }));
      assert.equal(response.ok, true);
      await settle();
    },
    /** The alarm as the runtime fires it: at the time last set, and never sooner. */
    fire: async () => {
      const at = alarms.at(-1);
      assert.equal(typeof at, "number", "an alarm is set");
      clock.at = Math.max(clock.at, at);
      await held.alarm();
    },
  };
}

function filled(t, count, options) {
  const ws = object(t, options);
  ws.store.rows.pinWorkspace("ws-1");
  ws.store.rows.setHome(HOMES.OBJECT);
  ws.store.rows.putRules(RULES);
  for (let n = 0; n < count; n += 1) {
    ws.row(n);
    ws.store.objects.put(`notes/${ID(n)}.md`, `# Note ${n}\n\nneedle ${n}\n`);
  }
  return ws;
}

const logged = (t) => {
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(JSON.parse(line)));
  return { builds: () => lines.filter((line) => line.event === "index_build" && line.index === "grep"), all: lines };
};

async function finish(ws, most = 200) {
  for (let n = 0; n < most; n += 1) {
    if (ws.store.grepBuild.wake() === null) return n;
    await ws.fire();
  }
  assert.fail("the build never finished");
}

test("the switch: on and build build, only on answers, anything else is off", (t) => {
  assert.deepEqual(["on", "build", "off", "ON", "", undefined].map((CONTEXT_GREP_INDEX) => grepIndexMode({ CONTEXT_GREP_INDEX })), ["on", "build", "off", "off", "off", "off"]);
  logged(t);
  const of = (mode) => {
    const { store } = object(t, { mode });
    return [store.grepIndex !== null, store.grepIndexServes];
  };
  assert.deepEqual([of("on"), of("build"), of("off")], [[true, true], [true, false], [false, false]]);
});

// Sabotage: drop the `isStarted()` guard in `saved` → a save of a workspace nobody greps asks for the alarm.
test("a workspace nobody greps keeps nothing of the index, on open or on a save", async (t) => {
  logged(t);
  const ws = filled(t, 3);
  await ws.save(1, "needle again");
  await ws.held.alarm();
  assert.deepEqual(grepTables(ws.disk.sql), []);
  assert.equal(ws.store.grepBuild.wake(), null);
});

// Sabotage: drop `asked()` in `workspaceStore.js` `answer` → no alarm is ever set and the index is never built.
test("the first grep starts the build, and it runs to the end on the alarm", async (t) => {
  const log = logged(t);
  const ws = filled(t, 600);
  const answer = await ws.grep();
  assert.equal(answer.served, true);
  assert.equal(ws.alarms.at(-1), ws.clock.at + GAP_MS);
  const alarms = await finish(ws);
  assert.ok(alarms > 1, "600 notes take more than one alarm");
  assert.equal(ws.pending(), 0);
  assert.equal(ws.disk.sql.exec("SELECT COUNT(*) AS n FROM ws_grep_notes").toArray()[0].n, 600);
  assert.ok(log.builds().every((line) => line.slices <= GREP_SLICES && line.failed === false));
  assert.equal(log.builds().reduce((sum, line) => sum + line.notes, 0), 600);
  // Up to date: another grep asks for nothing.
  await ws.grep();
  assert.equal(ws.store.grepBuild.wake(), null);
});

// Sabotage: await `armGrepBuild` in `fetch` → the alarm is set before the save's answer has left.
test("a save's answer leaves before the alarm is set for it", async (t) => {
  logged(t);
  const ws = filled(t, 2);
  await ws.grep();
  await finish(ws);
  const before = ws.alarms.length;
  await ws.held.fetch(new Request("https://workspace-store.internal/", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "put", key: `notes/${ID(1)}.md` })) }, body: "needle soon" }));
  assert.equal(ws.alarms.length, before);
  await settle();
  assert.equal(ws.alarms.length, before + 1);
});

// Sabotage: make `saved` always wake after `GAP_MS` → a stream of saves is an alarm a second and this counts more.
test("a stream of saves is one build a minute, and a save never runs one", async (t) => {
  const log = logged(t);
  const ws = filled(t, 5);
  await ws.grep();
  await finish(ws);
  const before = log.builds().length;
  const setBefore = ws.alarms.length;
  const first = ws.clock.at;
  for (let n = 0; n < 50; n += 1) {
    await ws.save(n % 2, `needle draft ${n}`);
    ws.clock.at += 1_000;
  }
  assert.equal(log.builds().length, before, "no save built anything");
  assert.equal(ws.store.grepBuild.wake(), first + GREP_SAVES_MS);
  assert.equal(ws.alarms.length, setBefore + 1, "fifty saves set the alarm once");
  await finish(ws);
  assert.equal(log.builds().length, before + 1);
  assert.equal(log.builds().at(-1).notes, 2, "two notes, however often they were saved");
  assert.equal(ws.pending(), 0);
});

// Sabotage: raise `GREP_SAVES` to 200 → the burst waits out the minute with more on the log than a grep reads.
test("a burst of saves with no grep is built before a grep would refuse the index", async (t) => {
  logged(t);
  const ws = filled(t, 150);
  await ws.grep();
  await finish(ws);
  let worst = 0;
  for (let n = 0; n < 150; n += 1) {
    await ws.save(n, `needle burst ${n}`);
    ws.clock.at += 50;
    if (ws.store.grepBuild.wake() !== null && ws.store.grepBuild.wake() <= ws.clock.at) await ws.held.alarm();
    worst = Math.max(worst, ws.pending());
  }
  assert.ok(worst <= FRESH_NOTES, `at most ${FRESH_NOTES} behind, was ${worst}`);
});

// Sabotage: leave the look at the log out of `wake()` → the woken object's alarm finds nothing to do and stops.
test("an evicted object goes on building by itself, with no new grep or save", async (t) => {
  logged(t);
  const ws = filled(t, 1200);
  await ws.grep();
  await ws.fire();
  assert.ok(ws.pending() > 0);
  const woken = object(t, { disk: ws.disk, clock: ws.clock });
  await woken.held.alarm();
  assert.equal(typeof woken.alarms.at(-1), "number");
  await finish(woken);
  assert.equal(woken.pending(), 0);
});

// Sabotage: leave `rulesChanged` out of `onTreeChange` → the stamp stays the old one until the next save.
test("changed access rules are read soon, and after an eviction by the next grep", async (t) => {
  logged(t);
  const ws = filled(t, 5);
  await ws.grep();
  await finish(ws);
  const stamp = () => ws.disk.sql.exec("SELECT value FROM ws_grep_meta WHERE name = 'rules'").toArray()[0].value;
  await ws.call("ws.rules.put", { rules: { ...RULES, etag: "m.2", accessVersion: 2 } });
  assert.equal(ws.store.grepBuild.wake(), ws.clock.at + GAP_MS);
  await finish(ws);
  assert.equal(stamp(), JSON.stringify([2, "m.2"]));
  await ws.call("ws.rules.put", { rules: { ...RULES, etag: "m.3", accessVersion: 3 } });
  const woken = object(t, { disk: ws.disk, clock: ws.clock });
  await woken.grep();
  await finish(woken);
  assert.equal(stamp(), JSON.stringify([3, "m.3"]));
});

// Sabotage: keep the failed `store.grepIndex` → it remembers tables that were rolled back and never recovers.
// Sabotage: retry after `GAP_MS` → the second wake is not the longer wait.
test("a failed build is rolled back, waits longer each time, and recovers; greps and saves go on", async (t) => {
  const log = logged(t);
  const ws = filled(t, 30);
  let broken = true;
  const exec = ws.disk.sql.exec;
  let writes = 0;
  ws.disk.sql.exec = (query, ...binds) => {
    if (broken && query.startsWith("INSERT INTO ws_grep_notes") && (writes += 1) % 5 === 0) throw new Error("disk projects/secret.md");
    return exec(query, ...binds);
  };
  await ws.grep();
  await ws.fire();
  assert.deepEqual(grepTables(ws.disk.sql), [], "a first slice that failed left nothing half made");
  assert.equal(ws.store.grepBuild.wake(), ws.clock.at + BACKOFF_MS);
  assert.equal(log.builds().at(-1).reason, "Error");
  assert.ok(!JSON.stringify(log.all).includes("secret"));
  const answer = await ws.grep();
  assert.equal(answer.notes.length, 30);
  await ws.save(1, "needle while broken");
  assert.equal(ws.store.grepBuild.wake(), ws.clock.at + BACKOFF_MS, "a grep does not cut the wait short");
  ws.clock.at += BACKOFF_MS;
  await ws.held.alarm();
  assert.equal(ws.store.grepBuild.wake(), ws.clock.at + 2 * BACKOFF_MS);
  broken = false;
  await finish(ws);
  assert.equal(ws.disk.sql.exec("SELECT COUNT(*) AS n FROM ws_grep_notes").toArray()[0].n, 30);
});

// Sabotage: call the work straight from `quietly` → the save throws.
test("a save or a grep never fails for the index's sake", (t) => {
  logged(t);
  const ws = filled(t, 1);
  const exec = ws.disk.sql.exec;
  ws.disk.sql.exec = (query, ...binds) => {
    if (/ws_grep_meta/.test(query)) throw new Error("no");
    return exec(query, ...binds);
  };
  ws.store.objects.put(`notes/${ID(0)}.md`, "needle still saved");
  assert.equal(new TextDecoder().decode(ws.store.objects.get(`notes/${ID(0)}.md`, {}).body), "needle still saved");
  ws.store.rows.home = () => {
    throw new Error("no");
  };
  ws.store.grepBuild.asked();
  ws.store.grepBuild.rulesChanged();
});

// Sabotage: run grep inside `indexBuilder.run` with words and meaning, sharing one wake → the calls below differ.
test("words, meaning and grep fail and wait apart", async (t) => {
  logged(t);
  const ws = filled(t, 5);
  let words = 0;
  ws.store.search.catchUp = () => ((words += 1), 0);
  ws.store.meaning.catchUp = async () => {
    throw new Error("model down");
  };
  ws.store.indexBuild.noted({ waiting: 1 });
  await ws.grep();
  await ws.fire();
  assert.equal(words, 1);
  assert.equal(ws.pending(), 0, "the model being down did not stop grep's build");
  assert.equal(ws.store.indexBuild.wake(), ws.clock.at + BACKOFF_MS);

  const other = filled(t, 5);
  other.store.grepIndex = { catchUp: () => { throw new Error("no"); } };
  let ran = 0;
  other.store.search.catchUp = () => ((ran += 1), 0);
  other.store.meaning.catchUp = async () => ({ waiting: 0 });
  other.store.indexBuild.noted({ waiting: 1 });
  await other.grep();
  await other.fire();
  assert.equal(ran, 1);
  assert.equal(other.store.indexBuild.wake(), null, "grep failing is not their failure");
  assert.equal(other.store.grepBuild.wake(), other.clock.at + BACKOFF_MS);
});

// Sabotage: leave out the `owed()` look between slices → the run takes every slice it may.
test("a build gives way to a write's mirror copy between two slices", async (t) => {
  const log = logged(t);
  const ws = filled(t, 600);
  await ws.grep();
  ws.clock.at += GAP_MS;
  const run = ws.store.grepBuild.run();
  ws.store.mirror.count = () => 1;
  await run;
  assert.equal(log.builds().at(-1).slices, 1);
  assert.equal(ws.store.grepBuild.wake(), ws.clock.at + GAP_MS);
});

// Sabotage: drop only the tables in `dropGrepIndex` → the triggers fail the save. Drop nothing → the tables stay.
// Sabotage: leave `DELETE FROM ws_grep_meta` out → the half-dropped index below is taken as built.
test("off drops all of it, saves cost what they did, and on again builds from scratch", async (t) => {
  logged(t);
  const ws = filled(t, 40);
  await ws.store.search.catchUp();
  await ws.grep();
  await finish(ws);
  assert.ok(grepTables(ws.disk.sql).length > 0);
  const others = () => ws.disk.sql.exec("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'ws\\_grep%' ESCAPE '\\' AND name NOT LIKE 'sqlite%' ORDER BY name").toArray();
  const before = others();
  const off = object(t, { disk: ws.disk, clock: ws.clock, mode: "off" });
  assert.deepEqual(grepTables(ws.disk.sql), []);
  assert.deepEqual(others(), before, "words and meaning keep their own logs");
  const wordsBefore = changeLog(ws.disk.sql, "ws_search").pending();
  await off.save(1, "needle under off");
  off.row(41);
  off.store.objects.put(`notes/${ID(41)}.md`, "needle made under off");
  await off.grep();
  await off.held.alarm();
  assert.deepEqual(grepTables(ws.disk.sql), [], "nothing makes them again");
  assert.equal(off.store.due.held().grepindex, null);
  assert.ok(changeLog(ws.disk.sql, "ws_search").pending() > wordsBefore, "the word index still hears of saves");

  const on = object(t, { disk: ws.disk, clock: ws.clock, mode: "on" });
  await on.grep();
  await finish(on);
  assert.equal(ws.disk.sql.exec("SELECT COUNT(*) AS n FROM ws_grep_notes").toArray()[0].n, 41);
});

test("a drop that stopped halfway is finished later, or rebuilt whole when switched on", async (t) => {
  logged(t);
  const ws = filled(t, 10);
  await ws.grep();
  await finish(ws);
  const exec = ws.disk.sql.exec;
  ws.disk.sql.exec = (query, ...binds) => {
    if (/DROP TABLE IF EXISTS "ws_grep_private"/.test(query)) throw new Error("stopped");
    return exec(query, ...binds);
  };
  object(t, { disk: ws.disk, clock: ws.clock, mode: "off" });
  ws.disk.sql.exec = exec;
  assert.ok(grepTables(ws.disk.sql).length > 0);
  assert.deepEqual(ws.disk.sql.exec("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'ws\\_grep%' ESCAPE '\\'").toArray(), [], "saves stopped paying first");
  const on = object(t, { disk: ws.disk, clock: ws.clock, mode: "on" });
  await on.grep();
  await finish(on);
  const answer = await on.grep();
  assert.equal(answer.notes.length, 10);
  assert.equal(answer.indexed, true);
  object(t, { disk: ws.disk, clock: ws.clock, mode: "off" });
  assert.deepEqual(grepTables(ws.disk.sql), []);
});

test("dropping one log leaves the others whole", (t) => {
  logged(t);
  const ws = filled(t, 1);
  for (const name of ["ws_search", "ws_grep"]) changeLog(ws.disk.sql, name).ensure();
  dropChangeLog(ws.disk.sql, "ws_grep");
  ws.row(9);
  assert.equal(changeLog(ws.disk.sql, "ws_search").pending() > 0, true);
  assert.throws(() => dropChangeLog(ws.disk.sql, "ws_grep_"), TypeError);
});

// Sabotage: hand `workspaceGrepIndex` the shared metered SQL → `alarm.grepindex` counts none.
test("a build's rows are its own cost point and log line, apart from calls that ran meanwhile", async (t) => {
  const log = logged(t);
  const disk = durableSqlite();
  const exec = disk.sql.exec;
  // The runtime's cursor counts rows; here every statement reads one, and one that writes writes one.
  let grepWrites = 0;
  let counting = false;
  disk.sql.exec = (query, ...binds) => {
    const wrote = /^\s*(INSERT|UPDATE|DELETE)/i.test(query) ? 1 : 0;
    if (counting && /ws_grep/.test(query)) grepWrites += wrote;
    return { ...exec(query, ...binds), rowsRead: 1, rowsWritten: wrote };
  };
  const ws = filled(t, 600, { disk });
  await ws.grep();
  ws.points.length = 0;
  ws.clock.at += GAP_MS;
  counting = true;
  const alarm = ws.held.alarm();
  await settle();
  await ws.save(3, "needle saved during the build");
  await alarm;
  const cost = (op) => ws.points.filter(({ blobs }) => blobs[0] === "cost" && blobs[1] === op);
  const [build] = cost("alarm.grepindex");
  assert.ok(build.doubles[3] > 0);
  assert.equal(build.doubles[3], grepWrites, "every row the index wrote, and no other");
  assert.equal(log.builds().at(-1).rowsWritten, grepWrites);
  assert.ok(cost("put")[0].doubles[3] > 0, "the save kept its own rows");
  assert.equal(cost("alarm.index").length, 0);
  assert.deepEqual(Object.keys(log.builds().at(-1)).sort(), ["event", "failed", "grepWaiting", "index", "ms", "notes", "rowsRead", "rowsWritten", "slices"]);
});
