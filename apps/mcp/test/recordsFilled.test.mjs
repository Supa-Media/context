/**
 * What Projects' old tables say, copied once into the records Context keeps for any app
 * (`packages/projects/object/recordsFilled.js`, SUPA-542), through the real object asleep and awake again. Fake values only.
 *
 * Sabotage, confirmed, each caught here: copy nothing; fill the asks but not the people's; take the record's asks where an
 * older gateway wrote the table since; keep the read as the table has it there; go on after a statement failed without
 * undoing the rest; keep the asks of a record with no read beside it; mark a copy that failed as done; copy again at every wake; expect the columns an old table lacks.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { A, B, GRAPH, OWNERS, world } from "./stepsWorld.mjs";

const RECORDS = ["DELETE FROM ws_last_asked", "DELETE FROM ws_last_read", "DELETE FROM ws_project_meta WHERE k = 'records_filled_1'"];
const ON = { CONTEXT_LIFECYCLE_ROWS: "steps" };
const records = (w) => [w.kept("ws_last_asked"), w.kept("ws_last_read")];
const queued = (w) => w.store.sql.exec("SELECT bot, note_key, thread_key, at, due FROM ws_bot_asks ORDER BY bot, note_key, thread_key").toArray();
const saved = async (t, env = ON) => {
  const w = await world(t, env);
  await w.save(A, OWNERS, "a1");
  await w.save(B, GRAPH, "b1");
  return w;
};

test("a workspace asleep since before the records wakes with all of them, and asks nobody again", async (t) => {
  const w = await saved(t);
  const before = records(w);
  const asked = queued(w);
  assert.ok(before[0].length > 4 && before[1].length === 2 && asked.length > 2);
  let next;
  assert.deepEqual(await w.said("lifecycle_records_filled", async () => (next = await w.wake(...RECORDS))), [{ sheets: 2, read: 2, asked: 2, people: 2, left: 0 }]);
  assert.deepEqual(records(w), before);
  // A sweep has nothing to hand over, and the same save read again adds and drops nothing.
  const { lifecycleAsks } = next.store.apps.of("projects").app;
  assert.deepEqual(lifecycleAsks.stale(() => true), []);
  const { added, dropped } = lifecycleAsks.saved({ path: A, text: OWNERS });
  assert.deepEqual([added, dropped, queued(w)], [0, 0, asked]);
  // Once: nothing is read of it at the next wake.
  assert.deepEqual(await w.said("lifecycle_records_filled", () => w.wake()), []);
});

test("tables from before a line's words were kept are filled from too", async (t) => {
  const w = await saved(t);
  const people = w.kept("ws_last_asked").filter(({ thread }) => thread.startsWith("lifecycle-request:"));
  const columns = ["owner", "state", "done_when", "prompt", "step_assigned", "expects"].map((name) => `ALTER TABLE ws_lifecycle_asks DROP COLUMN ${name}`);
  assert.deepEqual(await w.said("lifecycle_records_filled", () => w.wake(...RECORDS, ...columns, "ALTER TABLE ws_lifecycle_files DROP COLUMN mode")), [{ sheets: 2, read: 2, asked: 2, people: 2, left: 0 }]);
  assert.deepEqual(w.kept("ws_last_asked").filter(({ thread }) => thread.startsWith("lifecycle-request:")), people);
  // Read under no rules it names, so it is read again.
  assert.deepEqual(w.kept("ws_last_read").map(({ said }) => said), ["", ""]);
});

test("a sheet an older gateway saved after is kept as that save asked, and read again", async (t) => {
  const w = await saved(t);
  const counted = await w.said("lifecycle_records_filled", () => w.wake(RECORDS[2], "UPDATE ws_lifecycle_files SET etag = 'a2' WHERE path LIKE 'projects/a/%'", "DELETE FROM ws_lifecycle_asks WHERE bot = 'aide' AND path LIKE 'projects/a/%'", "UPDATE ws_lifecycle_asks SET since = 7 WHERE bot = 'keeper' AND path LIKE 'projects/a/%'"));
  assert.deepEqual(counted, [{ sheets: 2, read: 1, asked: 1, people: 1, left: 0 }]);
  const [noteId] = w.kept("ws_lifecycle_files").filter(({ etag }) => etag === "a2").map((row) => row.note_id);
  assert.deepEqual(w.kept("ws_last_read").filter((row) => row.note_id === noteId).map(({ etag, said }) => [etag, said]), [[null, ""]]);
  assert.deepEqual(w.kept("ws_last_asked").filter((row) => row.note_id === noteId && row.thread.startsWith("lifecycle:")).map(({ bot, since }) => [bot, since]), [["keeper", 7]]);
});

test("a copy that fails leaves nothing half done, never stops the wake, and is tried again", async (t) => {
  const w = await saved(t);
  const before = records(w);
  const refuse = "CREATE TRIGGER refuse BEFORE INSERT ON ws_last_asked WHEN NEW.note_id LIKE '%42' BEGIN SELECT RAISE(ABORT, 'no room'); END";
  assert.deepEqual(await w.said("lifecycle_records_failed", () => w.wake(...RECORDS, refuse)), [{ error: "Error" }]);
  assert.deepEqual(records(w), [[], []]);
  assert.deepEqual(await w.said("lifecycle_records_filled", () => w.wake("DROP TRIGGER refuse")), [{ sheets: 2, read: 2, asked: 2, people: 2, left: 0 }]);
  assert.deepEqual(records(w), before);
});

test("asks kept before which save was read was kept too are the table's, though they name the same bots", async (t) => {
  const w = await saved(t);
  await w.wake("DELETE FROM ws_last_read", RECORDS[2], "UPDATE ws_lifecycle_asks SET since = 7, state = 'blocked' WHERE path LIKE 'projects/a/%'", "UPDATE ws_step_requests SET expects = 'decision'");
  assert.deepEqual(w.kept("ws_last_asked").filter(({ since }) => since === 7).map(({ bot, said }) => [bot, JSON.parse(said)[0]]), [["aide", "blocked"], ["keeper", "blocked"]]);
  assert.deepEqual(w.kept("ws_last_asked").filter(({ thread }) => thread.startsWith("lifecycle-request:")).map(({ said }) => JSON.parse(said)[1]), ["decision", "decision"]);
});
