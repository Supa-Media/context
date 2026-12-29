/**
 * SUPA-484: the orphan-key report runs from the workspace object's alarm. It reports unnamed id keys and deletes
 * nothing (unnamed bytes may be a person's only copy of their words). These tests use the object's own bytes store
 * (`texObjects`) over node:sqlite, and check the wiring in `workspaceStore.js` (the due table and `runAlarm`) by reading it.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { newNoteId } from "../src/store/noteIdKeys.js";
import { ORPHAN_GRACE_MS } from "../src/store/orphanKeys.js";
import { orphanKeysJob, ORPHAN_SWEEP_EVERY_MS } from "../src/workspaceStore/orphanKeysJob.js";
import { dueTimes } from "../src/workspaceStore/dueTimes.js";
import { texObjects } from "../src/texStore/objects.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;

function durableSql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec(query, ...binds) {
      const statement = db.prepare(query);
      if (/^\s*(SELECT|PRAGMA)/i.test(query)) {
        const rows = statement.all(...binds);
        return { toArray: () => rows };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

const NOW = Date.parse("2026-12-27T12:00:00Z");
const OLD = (n) => newNoteId(NOW - 2 * ORPHAN_GRACE_MS - n * 1000);

/** The object's bytes store, with every delete counted (and refused), so a test can prove none happens. */
function fixture() {
  const sql = durableSql();
  sql.exec("CREATE TABLE ws_rows (id TEXT, note_id TEXT, path TEXT)");
  const objects = texObjects(sql, { now: () => NOW });
  const deletes = [];
  const realDelete = objects.delete.bind(objects);
  objects.delete = (keys) => {
    deletes.push(keys);
    return realDelete(keys);
  };
  return { sql, objects, deletes };
}

test("the scheduled run reports an unnamed id key and leaves every byte in place", { skip }, async () => {
  const { sql, objects, deletes } = fixture();
  const HELD = OLD(1);
  const ORPHAN = OLD(2);
  const FRESH = newNoteId(NOW - 1000);
  for (const id of [HELD, ORPHAN, FRESH]) await objects.put(`notes/${id}.md`, "words");
  sql.exec("INSERT INTO ws_rows (id, note_id, path) VALUES (?, ?, ?)", "row-1", HELD, "a.md");

  const logged = [];
  const job = orphanKeysJob({ sql, objects, home: () => "object", now: () => NOW, log: (event, fields) => logged.push({ event, ...fields }) });
  assert.equal(job.wake(), NOW + ORPHAN_SWEEP_EVERY_MS, "the first pass waits one interval, arming no alarm at once");
  const result = await job.run();
  assert.deepEqual({ orphans: result.orphans, listed: result.listed, next: result.next }, { orphans: [`notes/${ORPHAN}.md`], listed: 3, next: null });
  assert.notEqual(await objects.head(`notes/${ORPHAN}.md`), null, "the unnamed bytes are still there");
  assert.notEqual(await objects.head(`notes/${HELD}.md`), null);
  assert.notEqual(await objects.head(`notes/${FRESH}.md`), null);
  assert.deepEqual(deletes, [], "nothing was deleted");
  assert.deepEqual(logged, [{ event: "orphan_keys_reported", orphans: 1, listed: 3, more: false }], "the log carries counts, never a key");
});

test("a run caps its keys and the next run resumes from the cursor", { skip }, async () => {
  const { objects, sql, deletes } = fixture();
  const ids = [1, 2, 3, 4, 5].map((n) => OLD(n));
  for (const id of ids) await objects.put(`notes/${id}.md`, "words");
  const job = orphanKeysJob({ sql, objects, home: () => "object", now: () => NOW, maxKeys: 2, log: () => {} });
  const first = await job.run();
  assert.notEqual(first.next, null, "a capped run leaves a cursor");
  let runs = 1;
  let last = first;
  let reported = first.orphans.length;
  while (last.next !== null && runs < 10) {
    last = await job.run();
    reported += last.orphans.length;
    runs += 1;
  }
  assert.equal(last.next, null);
  assert.equal(reported, 5, "every unnamed key was reported exactly once over the pass");
  for (const id of ids) assert.notEqual(await objects.head(`notes/${id}.md`), null);
  assert.deepEqual(deletes, []);
});

test("where the tree is held elsewhere the job does nothing", { skip }, async () => {
  const { sql, objects, deletes } = fixture();
  const ORPHAN = OLD(1);
  await objects.put(`notes/${ORPHAN}.md`, "words");
  const job = orphanKeysJob({ sql, objects, home: () => "control-plane", now: () => NOW, log: () => {} });
  assert.equal(job.wake(), null);
  assert.deepEqual(await job.run(), { orphans: [], listed: 0, next: null });
  assert.notEqual(await objects.head(`notes/${ORPHAN}.md`), null);
  assert.deepEqual(deletes, []);
});

test("the object's due table and alarm run the report (source wiring)", () => {
  const source = readFileSync(fileURLToPath(new URL("../src/workspaceStore.js", import.meta.url)), "utf8");
  assert.match(source, /import \{ orphanKeysJob \} from "\.\/workspaceStore\/orphanKeysJob\.js"/);
  assert.match(source, /store\.orphanKeys = orphanKeysJob\(\{ sql, objects, home: \(\) => rows\.home\(\), log \}\)/);
  assert.match(source, /orphankeys: \{ wake: \(\) => store\.orphanKeys\?\.wake\(\) \?\? null \}/);
  assert.match(source, /await runIfDue\("orphankeys", "orphan_keys_failed", \(\) => store\.orphanKeys\.run\(\)\);/);
});

test("nothing in the object's orphan path can delete (source wiring)", () => {
  const job = readFileSync(fileURLToPath(new URL("../src/workspaceStore/orphanKeysJob.js", import.meta.url)), "utf8");
  const report = readFileSync(fileURLToPath(new URL("../src/store/orphanKeys.js", import.meta.url)), "utf8");
  assert.doesNotMatch(job, /\.delete\(|removeOrphan|sweepOrphanKeys/);
  assert.doesNotMatch(report, /\.delete\(/);
});

test("the deadline, cursor and sweep state persist in the object's SQL across a restart", { skip }, async () => {
  const { sql, objects } = fixture();
  const ids = [1, 2, 3, 4, 5].map((n) => OLD(n));
  for (const id of ids) await objects.put(`notes/${id}.md`, "words");

  // A second job instance over the same SQL stands for a restarted object: its memory is empty, the table is not.
  const firstJob = orphanKeysJob({ sql, objects, home: () => "object", now: () => NOW, maxKeys: 2, log: () => {} });
  const deadline = NOW + ORPHAN_SWEEP_EVERY_MS;
  assert.equal(firstJob.wake(), deadline);
  const first = await firstJob.run();
  assert.notEqual(first.next, null, "the first capped run leaves a cursor");
  assert.equal(firstJob.state().cursor, first.next);
  assert.equal(firstJob.state().sweptAt, NOW);
  assert.equal(firstJob.state().dueAt, deadline);

  const restartedAt = NOW + 1000;
  const restarted = orphanKeysJob({ sql, objects, home: () => "object", now: () => restartedAt, maxKeys: 2, log: () => {} });
  assert.equal(restarted.wake(), deadline, "a restart keeps the six-hour deadline instead of starting a new wait");
  assert.equal(restarted.state().cursor, first.next, "and keeps the cursor from the last page");
  const second = await restarted.run();
  assert.equal(second.listed, 2, "the restarted run resumes after the saved cursor, not from the start");
  assert.equal(restarted.state().cursor, second.next);
  assert.equal(restarted.state().dueAt, restartedAt + ORPHAN_SWEEP_EVERY_MS);

  const thirdJob = orphanKeysJob({ sql, objects, home: () => "object", now: () => restartedAt + 1000, maxKeys: 2, log: () => {} });
  const reported = new Set([...first.orphans, ...second.orphans]);
  let last = await thirdJob.run();
  for (const key of last.orphans) reported.add(key);
  while (last.next !== null) {
    last = await thirdJob.run();
    for (const key of last.orphans) reported.add(key);
  }
  assert.equal(reported.size, 5, "over the restarted runs every unnamed key was reported once");
  assert.equal(thirdJob.state().cursor, null, "a completed pass clears the cursor");
});

test("scheduler: the due table asks the orphan job for its time, and a due pass runs the job and records it", { skip }, async () => {
  const { sql, objects } = fixture();
  const ORPHAN = OLD(1);
  await objects.put(`notes/${ORPHAN}.md`, "words");
  const clock = { now: NOW };
  const job = orphanKeysJob({ sql, objects, home: () => "object", now: () => clock.now, log: () => {} });
  const due = dueTimes(sql, { now: () => clock.now, kinds: { orphankeys: { wake: () => job.wake() } } });

  assert.equal(due.next(), NOW + ORPHAN_SWEEP_EVERY_MS, "the due table takes the first pass time from the job");
  assert.equal(due.isDue("orphankeys"), false, "not due before its six-hour deadline");
  clock.now = NOW + ORPHAN_SWEEP_EVERY_MS;
  assert.equal(due.isDue("orphankeys"), true, "due at the deadline");
  const result = await job.run();
  assert.deepEqual(result.orphans, [`notes/${ORPHAN}.md`]);
  due.ran("orphankeys", clock.now);
  assert.equal(due.isDue("orphankeys"), false, "after the pass it is due a full interval later");
  assert.equal(due.held().orphankeys, clock.now + ORPHAN_SWEEP_EVERY_MS);
  assert.equal(job.state().dueAt, clock.now + ORPHAN_SWEEP_EVERY_MS);
});
