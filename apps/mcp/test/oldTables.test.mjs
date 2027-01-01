/**
 * The end of the five tables Projects kept lifecycle steps in (`packages/projects/object/oldTables.js`, SUPA-542), through
 * the real object asleep and awake again: what they say is in Context's records before they go, and nobody is asked
 * again. `fixtures/workspaceDec30.json` is a whole object as a released gateway left it. Fake values only.
 *
 * Sabotage, confirmed, each caught here: drop without copying; copy the asks but not the people's; take the record's asks
 * where an older gateway wrote the table since, or where no read was kept beside them; keep the read as the table has it
 * there; drop outside the transaction; go on sweeping or saving while the tables are still there; never try again, or at
 * every check-in, or as often after every failure; drop where a sheet is left out; leave one of the five; expect the
 * columns an old table lacks; take a state never kept for one that changed; make the records' tables only where old ones are.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { oldTables } from "../src/projects/objectRules.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { projectsOnHere } from "./helpers/projectsOn.mjs";
import { A, B, GRAPH, OWNERS } from "./stepsWorld.mjs";
import { WorkspaceStore } from "../src/workspaceStore.js";

const DEC30 = JSON.parse(readFileSync(new URL("./fixtures/workspaceDec30.json", import.meta.url), "utf8"));
const TABLES = ["ws_lifecycle_files", "ws_lifecycle_asks", "ws_lifecycle_unknown", "ws_step_requests", "ws_project_sheets"];
const SAVED = Date.parse("2026-12-07T15:00:00Z");
const DONE = Date.parse("2026-12-06T15:00:00Z");

/** Another object over the same database, as one that slept wakes. */
function wakeOn({ sql, transact }) {
  const waits = [];
  const object = new WorkspaceStore(
    { id: { toString: () => "object-ws_fake" }, storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} }, waitUntil: (promise) => waits.push(promise), getWebSockets: () => [], acceptWebSocket() {}, setWebSocketAutoResponse() {} },
    { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret", CONTEXT_POSITION_ACTOR_LINKS: "on" },
  );
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await Promise.allSettled(waits.splice(0));
    }
  };
  const call = async (op, fields) => {
    const answer = await (await object.fetch(new Request(`https://store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: "ws_fake", scope: "private", groups: [], audience: "member", ...fields }) }))).json();
    await settle();
    return answer;
  };
  return { store: object.ready(), call, settle };
}

/** The object of Dec 30, still asleep: its database, `wake` after some statements, and what it logged meanwhile. */
function asleep(t) {
  let at = SAVED + 9 * 86_400_000;
  t.mock.method(Date, "now", () => at);
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));
  const lines = [];
  t.mock.method(console, "log", (line) => void lines.push(JSON.parse(line)));
  const storage = durableSqlite();
  const { sql } = storage;
  const triggers = DEC30.schema.filter((statement) => statement.startsWith("CREATE TRIGGER"));
  for (const statement of DEC30.schema) if (!triggers.includes(statement)) sql.exec(statement);
  for (const [table, rows] of Object.entries(DEC30.rows)) {
    for (const row of rows) sql.exec(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, ...Object.values(row).map((value) => (value?.b64 === undefined ? value : Buffer.from(value.b64, "base64"))));
  }
  // After the rows, which are all theirs already.
  for (const statement of triggers) sql.exec(statement);
  projectsOnHere(sql);
  const kept = (table, rest = "") => sql.exec(`SELECT * FROM ${table} ${rest}`).toArray();
  return {
    sql,
    kept,
    tick: (ms) => (at += ms),
    async wake(...changes) {
      for (const change of changes) sql.exec(change);
      const w = wakeOn(storage);
      await w.settle();
      return w;
    },
    said: (event) => lines.splice(0).filter((line) => line.event === event).map(({ event: _event, ...rest }) => rest),
    left: () => TABLES.filter((table) => sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).toArray().length > 0),
    asked: () => kept("ws_last_asked", "WHERE thread LIKE 'lifecycle:%' ORDER BY note_id, thread, bot").map(({ note_id: id, thread, bot, since }) => [id.slice(-2), thread.slice("lifecycle:".length), bot, since]),
    people: () => kept("ws_last_asked", "WHERE thread LIKE 'lifecycle-request:%' ORDER BY thread").map(({ thread, bot, said }) => [thread.slice("lifecycle-request:".length), bot, ...JSON.parse(said)]),
    read: () => kept("ws_last_read", "ORDER BY note_id").map(({ note_id: id, etag, said }) => [id.slice(-2), etag, said]),
    /** Whom the bots' queue, the people's asks and the log of asks hold. */
    queued: () => [kept("ws_bot_asks", "WHERE kind = 'doc' ORDER BY bot, note_key, thread_key"), kept("ws_obligations", "ORDER BY id"), kept("ws_obligation_events", "ORDER BY seq")],
  };
}

const ASKED = [["41", "qa", "aide", DONE], ["41", "qa", "keeper", DONE], ["42", "build", "keeper", SAVED], ["42", "review", "aide", SAVED]];
const PEOPLE = [["look", "@ben", "Look", "work"], ["qa", "@nora", "Check, twice", "work"]];

/** A check-in: each sheet it names is handed over as the gateway reads it from the files bucket. */
async function checkIn(w, texts = { [A]: OWNERS, [B]: GRAPH }) {
  const named = [];
  for (let round = 0; round < 4; round += 1) {
    const { paths = [] } = await w.call("ws.lifecycle.stale", {});
    if (paths.length === 0) return named;
    for (const path of paths) await w.call("ws.lifecycle.saved", { path, text: texts[path], etag: w.store.rows.byPath(path).etag });
    named.push(...paths);
  }
  return assert.fail("handed over at every check-in");
}

test("a workspace asleep since Dec 30 wakes with its records filled and the five tables gone, and nobody is asked again", async (t) => {
  const w = asleep(t);
  const before = w.queued();
  assert.equal(before[0].length, 4);
  const schema = () => new Map(w.sql.exec("SELECT name, sql FROM sqlite_master WHERE type = 'table'").toArray().map((row) => [row.name, row.sql]));
  const had = schema();
  const now = await w.wake();
  assert.deepEqual(w.said("lifecycle_tables_dropped"), [{ sheets: 2, read: 2, asked: 2, people: 2, left: 0 }]);
  assert.deepEqual([w.left(), w.asked(), w.people(), w.read()], [[], ASKED, PEOPLE, [["41", "a1", "routing-v6:"], ["42", "b1", "routing-v6:"]]]);
  // Those five and no other.
  assert.deepEqual([...had.keys()].filter((name) => !schema().has(name)).sort(), [...TABLES].sort());
  // Its rows were never read into the index: the first check-in hands both sheets over, and asks nobody anew.
  assert.deepEqual((await checkIn(now)).sort(), [A, B]);
  assert.deepEqual(w.queued(), before);
  assert.deepEqual(w.asked(), ASKED);
  // A step that moves on goes as any does; the one beside it keeps its start.
  w.sql.exec("UPDATE ws_rows SET etag = 'b2' WHERE path = ?", B);
  await now.call("ws.form.saved", { path: B, text: GRAPH.replace(",pending,Build", ",done,Build"), etag: "b2" });
  assert.deepEqual(w.asked().slice(2), [["42", "review", "aide", SAVED], ["42", "ship", "aide", Date.now()]]);
  // And once: the next wake has nothing to do.
  await w.wake();
  assert.deepEqual([w.said("lifecycle_tables_dropped"), w.left()], [[], []]);
});

test("one older still, before a line's words and the rules a sheet was read under were kept", async (t) => {
  const w = asleep(t);
  const before = w.queued();
  const now = await w.wake(
    ...["owner", "state", "done_when", "prompt", "step_assigned", "expects"].map((name) => `ALTER TABLE ws_lifecycle_asks DROP COLUMN ${name}`),
    "ALTER TABLE ws_lifecycle_files DROP COLUMN mode", "DROP TABLE ws_step_requests", "DROP TABLE ws_project_sheets",
  );
  assert.deepEqual([w.left(), w.asked()], [[], ASKED]);
  // Not for a bot a runner of ours works either, which is asked again where a step moves on: what state these were in was never kept.
  now.store.areaRoutines.inbox.states.managed = () => true;
  await checkIn(now);
  assert.deepEqual(w.queued(), before, "no second ask, and nothing in the log");
});

test("a copy that fails keeps every table and asks nobody anything, until one works", async (t) => {
  const w = asleep(t);
  const before = w.queued();
  const now = await w.wake(
    "CREATE TABLE ws_last_asked (note_id TEXT NOT NULL, thread TEXT NOT NULL, bot TEXT NOT NULL, since INTEGER NOT NULL, said TEXT NOT NULL, PRIMARY KEY (note_id, thread, bot)) WITHOUT ROWID",
    "CREATE TRIGGER refuse BEFORE INSERT ON ws_last_asked WHEN NEW.note_id LIKE '%42' BEGIN SELECT RAISE(ABORT, 'no room'); END",
  );
  assert.deepEqual(w.said("lifecycle_tables_kept"), [{ error: "Error", left: null }]);
  assert.deepEqual([w.left(), w.asked(), w.read()], [TABLES, [], []]);
  for (const table of TABLES) assert.deepEqual(JSON.parse(JSON.stringify(w.kept(table))), DEC30.rows[table], table);
  // Neither a save nor a check-in is read for its asks meanwhile.
  await now.call("ws.form.saved", { path: A, text: OWNERS, etag: "a1" });
  await now.call("ws.lifecycle.stale", {});
  await now.call("ws.lifecycle.stale", {});
  assert.deepEqual(w.said("lifecycle_tables_kept"), [], "not tried again at every check-in");
  assert.deepEqual([w.queued(), w.asked()], [before, []]);
  w.tick(61_000);
  await now.call("ws.lifecycle.stale", {});
  assert.deepEqual(w.said("lifecycle_tables_kept"), [{ error: "Error", left: null }]);
  w.sql.exec("DROP TRIGGER refuse");
  w.tick(61_000);
  await now.call("ws.lifecycle.stale", {});
  assert.deepEqual(w.left(), TABLES, "half as often after a second failure");
  w.tick(60_000);
  await checkIn(now);
  assert.deepEqual([w.left(), w.asked(), w.people(), w.queued()], [[], ASKED, PEOPLE, before]);
});

test("a table whose every row can't be kept in the records is not dropped", (t) => {
  t.mock.method(console, "log", () => {});
  const { sql, transact } = durableSqlite();
  for (const statement of DEC30.schema.filter((each) => TABLES.some((name) => each.includes(name)))) sql.exec(statement);
  for (const row of DEC30.rows.ws_lifecycle_asks) sql.exec(`INSERT INTO ws_lifecycle_asks (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, ...Object.values(row));
  const has = (table) => sql.exec("SELECT 1 FROM pragma_table_info(?)", table).toArray().length > 0;
  // Records that take what they are given and say nothing of it.
  const db = { exec: (...asked) => sql.exec(...asked), has, lastAsked: () => ({ of: () => [], keep() {} }), lastRead: () => ({ of: () => undefined, keep() {} }) };
  assert.equal(oldTables({ db, together: transact }).gone(), false);
  assert.ok(TABLES.every(has));
});

test("a sheet a gateway from before the records saved again, or whose read wasn't kept, is taken as the table has it and read again", async (t) => {
  for (const [reads, expected] of [[["41", "a1", "routing-v6:"], ["41", null, ""]], [null, ["41", "a2", "routing-v6:"]]]) {
    const w = asleep(t);
    const keep = (thread, bot) => `INSERT INTO ws_last_asked VALUES ('0199a000-0000-7000-8000-000000000041', 'lifecycle:${thread}', '${bot}', 5, '["ready","owner",null,"Old","","",0,"work"]')`;
    await w.wake(
      "CREATE TABLE ws_last_asked (note_id TEXT NOT NULL, thread TEXT NOT NULL, bot TEXT NOT NULL, since INTEGER NOT NULL, said TEXT NOT NULL, PRIMARY KEY (note_id, thread, bot)) WITHOUT ROWID",
      "CREATE TABLE ws_last_read (reader TEXT NOT NULL, note_id TEXT NOT NULL, etag TEXT, said TEXT NOT NULL, PRIMARY KEY (reader, note_id)) WITHOUT ROWID",
      keep("qa", "aide"), keep("qa", "keeper"),
      ...(reads === null ? [] : [`INSERT INTO ws_last_read VALUES ('lifecycle', '0199a000-0000-7000-8000-000000000041', '${reads[1]}', '${reads[2]}')`]),
      "UPDATE ws_lifecycle_files SET etag = 'a2' WHERE path LIKE 'projects/a/%'",
    );
    assert.deepEqual([w.asked(), w.read()[0]], [ASKED, expected]);
    assert.deepEqual(w.kept("ws_last_asked", "WHERE thread = 'lifecycle:qa'").map(({ said }) => JSON.parse(said)[0]), ["active", "active"]);
  }
});

test("tables an older gateway made again after they were gone, empty or saved to, go the same way", async (t) => {
  const w = asleep(t);
  await w.wake();
  w.said();
  const before = [w.asked(), w.people(), w.read(), w.queued()];
  const again = DEC30.schema.filter((each) => TABLES.some((name) => each.includes(name)));
  await w.wake(...again);
  assert.deepEqual([w.said("lifecycle_tables_dropped"), w.left()], [[{ sheets: 0, read: 0, asked: 0, people: 0, left: 0 }], []]);
  assert.deepEqual([w.asked(), w.people(), w.read(), w.queued()], before);
});

test("the records' own tables are there from the wake, old tables or none", async (t) => {
  const w = asleep(t);
  const now = await w.wake(...TABLES.map((name) => `DROP TABLE ${name}`));
  const { sql } = w;
  const made = () => sql.exec("SELECT name FROM sqlite_master WHERE name IN ('ws_last_asked', 'ws_last_read') ORDER BY name").toArray().map(({ name }) => name);
  assert.deepEqual(made(), ["ws_last_asked", "ws_last_read"]);
  // A project's page saved in a transaction that is undone, which is the first to read a record.
  assert.throws(() => now.store.transact(() => {
    now.store.onTreeChange({ paths: ["projects/a/about.md"] });
    throw new RangeError("undone");
  }), RangeError);
  await now.call("ws.lifecycle.stale", {});
  assert.deepEqual(made(), ["ws_last_asked", "ws_last_read"]);
});
