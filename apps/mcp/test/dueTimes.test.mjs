// The workspace object's one list of when each background job is next due (`src/workspaceStore/dueTimes.js`).
// Dev2, 2026-12-16 (`projects/one-alarm-scheduler` in @supa): the alarm fired about every 10 seconds and asked every
// job "when are you next due?" each time, about 76% of @supa's row reads. These tests hold the list to asking a job
// only when its work changed, after it ran, or as a timed safety net, and the alarm to running only jobs that are due.

import test from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { dueTimes, RECHECK_MS } from "../src/workspaceStore/dueTimes.js";

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, set: (next) => (t = next), add: (ms) => (t += ms) };
}

function counted(answer) {
  const job = { calls: 0, answer, wake: () => (job.calls += 1, typeof job.answer === "function" ? job.answer() : job.answer) };
  return job;
}

// Sabotage: make `dueOf` call `ask` every time → the second and third looks count more calls and this fails.
test("a job is asked once, then its time is served from the list until its work changes", () => {
  const { sql } = durableSqlite();
  const c = clock();
  const job = counted(c.now() + 60_000);
  const due = dueTimes(sql, { now: c.now, kinds: { routines: job } });
  assert.equal(due.next(), c.now() + 60_000);
  due.next();
  due.next();
  assert.equal(job.calls, 1);
  job.answer = c.now() + 5_000;
  assert.equal(due.next(), c.now() + 60_000, "an unannounced change waits for the safety net");
  due.touch("routines");
  assert.equal(due.next(), c.now() + 5_000);
  assert.equal(job.calls, 2);
});

test("an answer older than the safety net is asked again, so a change nothing announced is still found", () => {
  const { sql } = durableSqlite();
  const c = clock();
  const job = counted(null);
  const due = dueTimes(sql, { now: c.now, kinds: { obligations: job } });
  assert.equal(due.next(), null);
  job.answer = c.now() + 1_000;
  c.add(RECHECK_MS - 1);
  assert.equal(due.next(), null);
  c.add(1);
  assert.equal(due.next(), job.answer);
  assert.equal(job.calls, 2);
});

test("a cheap kind is asked every time, and the earliest kind sets the alarm", () => {
  const { sql } = durableSqlite();
  const c = clock();
  const mirror = counted(null);
  const forms = counted(c.now() + 30_000);
  const due = dueTimes(sql, { now: c.now, kinds: { mirror: { ...mirror, always: true, wake: mirror.wake }, forms } });
  assert.equal(due.next(), c.now() + 30_000);
  mirror.answer = c.now() + 2_000;
  assert.equal(due.next(), c.now() + 2_000);
  assert.equal(mirror.calls, 2);
  assert.equal(forms.calls, 1);
});

// Sabotage: drop the `gap` push in `ask` → the stale "run now" stays at now and the alarm refires at once.
test("a job marked stale by a stream of saves runs at most once a gap, not on every save", () => {
  const { sql } = durableSqlite();
  const c = clock();
  const stalls = { gap: 60_000, wake: () => c.now() };
  const due = dueTimes(sql, { now: c.now, kinds: { stalls } });
  assert.equal(due.isDue("stalls"), true, "the first stale run is not held back");
  due.ran("stalls");
  c.add(10_000);
  due.touch("stalls");
  assert.equal(due.isDue("stalls"), false);
  assert.equal(due.next(), c.now() - 10_000 + 60_000);
  c.add(50_000);
  assert.equal(due.isDue("stalls"), true);
});

test("a job whose wake throws is not due, and the others still are", () => {
  const { sql } = durableSqlite();
  const c = clock();
  const due = dueTimes(sql, {
    now: c.now,
    kinds: {
      botwake: { wake: () => { throw new Error("boom"); } },
      index: { always: true, wake: () => c.now() },
    },
  });
  assert.equal(due.isDue("botwake"), false);
  assert.equal(due.isDue("index"), true);
  assert.equal(due.next(), c.now());
});

test("times are kept in ws_due, one row a kind, written only when they change", () => {
  const { sql } = durableSqlite();
  const c = clock();
  const job = counted(c.now() + 1_000);
  const due = dueTimes(sql, { now: c.now, kinds: { forms: job } });
  due.next();
  const rows = () => sql.exec("SELECT kind, at FROM ws_due").toArray().map((row) => ({ ...row }));
  assert.deepEqual(rows(), [{ kind: "forms", at: c.now() + 1_000 }]);
  job.answer = null;
  due.ran("forms");
  assert.deepEqual(rows(), [{ kind: "forms", at: null }]);
  assert.deepEqual(due.held(), { forms: null });
});

// The real object: an alarm with nothing due runs no job, and a failed mirror send backs off instead of every 30 s.
// Sabotage: in `runAlarm`, call `store.obligationsDue.run()` without `runIfDue` → the spy counts a run and this fails.
test("the workspace object's alarm runs only the jobs that are due", async () => {
  const { WorkspaceStore } = await import("../src/workspaceStore.js");
  const { sql, transact } = durableSqlite();
  const alarms = [];
  const state = {
    id: { toString: () => "object-id-due" },
    storage: { sql, transactionSync: transact, getAlarm: async () => null, setAlarm: async (at) => void alarms.push(at), deleteAlarm: async () => {} },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, {});
  const store = object.ready();
  let handed = 0;
  let stallRuns = 0;
  store.obligationsDue.run = () => (handed += 1, []);
  store.apps.of("projects").app.projectStalls.run = () => (stallRuns += 1, []);
  await object.alarm();
  assert.equal(handed, 0);
  assert.equal(stallRuns, 0);
  // An obligation falls due: once the list hears of it, the next alarm hands it back.
  store.obligationsDue.wake = () => Date.now() - 1;
  object.armFor("obligations");
  await object.alarm();
  assert.equal(handed, 1);
  assert.equal(stallRuns, 0);
});

test("a mirror send that keeps failing waits 30 s, then longer, up to 5 minutes", async () => {
  const { WorkspaceStore } = await import("../src/workspaceStore.js");
  const { sql, transact } = durableSqlite();
  const state = {
    id: { toString: () => "object-id-retry" },
    storage: { sql, transactionSync: transact, getAlarm: async () => null, setAlarm: async () => {}, deleteAlarm: async () => {} },
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const store = new WorkspaceStore(state, {}).ready();
  const waits = [];
  for (let i = 0; i < 6; i += 1) {
    const at = Date.now();
    waits.push(Math.round((store.retry.failed(at) - at) / 1000));
  }
  assert.deepEqual(waits, [30, 60, 120, 240, 300, 300]);
  store.retry.cleared();
  const at = Date.now();
  assert.equal(Math.round((store.retry.failed(at) - at) / 1000), 30);
});
