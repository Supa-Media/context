/**
 * Open steps worked out from a sheet's rows, held against the tables that answer (`packages/projects/object/stepsKept.js`,
 * SUPA-542), through the real object. Fake values only.
 *
 * Sabotage, confirmed, each caught here: never compare `since`, or leave the people's requests out of `same`; take a
 * cut character as written; keep no start on the asks, from a save or the look; answer for a
 * sheet the index left a row out of; read `done when` by its old name; read an assignee's sheet as an owner's; look again
 * at once.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { appDb } from "../src/apps/objectDb.js";
import { stepsKept } from "../src/projects/objectRules.js";
import { projectsOnHere } from "./helpers/projectsOn.mjs";
import { cardText, objectOf } from "./texBotsWorld.mjs";

const bot = (name) => cardText({ holder: name, mail_name: name.toLowerCase(), bot: name.toLowerCase(), system: null });
const NOTES = {
  "bots/nora/aide/about.md": bot("Aide"),
  "bots/nora/keeper/about.md": bot("Keeper"),
  "areas/people/nora.md": "---\nkind: person\nname: Nora Quill\ndelegate: Aide\n---\n",
  "areas/people/ben.md": "---\nkind: person\ndelegate: Tex\n---\n",
  "organization/positions/pos-3/about.md": "---\nid: pos-3\nkind: bot\nholder: Keeper\nactor: keeper\n---\n",
  "projects/a/about.md": "---\nstatus: in progress\n---\n",
  "projects/b/about.md": "---\nstatus: in progress\nassignee: Aide\n---\n",
};
const A = "projects/a/lifecycle.csv";
const B = "projects/b/lifecycle.csv";
const OWNERS = "id,step,type,owner,approvers,approved,state,due,done when,prompt,at\nbrief,Write it,blocking,Keeper,,,done,,,,2026-12-06T15:00:00Z\nqa,\"Check, twice\",verification,Nora Quill,Keeper; Nobody Here,,active,2026-12-08T15:00:00Z,It holds,Try it,\nlook,Look,verification,@ben,,,active,,,Look at it,\n";
const GRAPH = "id,step,type,assignee,depends_on,state,instructions,done_when,evidence\nbuild,Build it,manual,position:pos-3,,pending,Build,It runs,\nreview,Review it,review,subagent:qa,,pending,Check it,Sound,\nship,Ship it,manual,Nora Quill,build,pending,Ship,Live,\n";

async function world(t) {
  const lines = [];
  t.mock.method(console, "log", (line) => void lines.push(line));
  t.mock.method(globalThis, "fetch", async () => Response.json({ ok: true }));
  const w = await objectOf("ws_fake", { lines: { system: null }, env: { CONTEXT_POSITION_ACTOR_LINKS: "on" } });
  projectsOnHere(w.store.sql);
  w.store.members.setMeta("identity", { kind: "personal", slug: "nora" });
  const folders = new Set(Object.keys(NOTES).flatMap((path) => path.split("/").slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"))));
  w.store.rows.put([...folders].map((path, i) => ({ id: `g-${i}`, path, kind: "folder", at: 1 })));
  let n = 10;
  for (const [path, text] of Object.entries(NOTES)) await w.put(n++, path, text);
  await w.settle();
  const save = async (path, text, etag) => {
    const id = path === A ? 41 : 42;
    w.store.rows.put([{ id: `row-${id}`, noteId: `0199a000-0000-7000-8000-0000000000${id}`, path, kind: "file", etag, size: text.length, at: Date.now() }]);
    await w.call("ws.form.saved", { path, text, etag });
    await w.settle();
  };
  const { lifecycleAsks } = w.store.apps.of("projects").app;
  /** What was logged under `event` while `work` ran, without the note's ID. */
  const said = async (event, work) => {
    lines.length = 0;
    await work();
    return lines.map((line) => JSON.parse(line)).filter((line) => line.event === event).map(({ event: _event, noteId: _noteId, ...rest }) => rest);
  };
  return { ...w, save, said, some: () => lifecycleAsks.checkSome(), change: (statement) => w.store.sql.exec(statement), kept: (table) => w.store.sql.exec(`SELECT * FROM ${table}`).toArray() };
}

test("after a save the rows say the same as the tables, in both shapes", async (t) => {
  const w = await world(t);
  assert.deepEqual(await w.said("lifecycle_steps_check", () => w.save(A, OWNERS, "a1")), [{ same: true, asks: 2, on: "save" }]);
  assert.deepEqual(await w.said("lifecycle_steps_check", () => w.save(B, GRAPH, "b1")), [{ same: true, asks: 2, on: "save" }]);
  // There was something to hold them against.
  assert.deepEqual(w.kept("ws_lifecycle_unknown").map((row) => row.name), ["Nobody Here"]);
  assert.deepEqual(w.kept("ws_step_requests").map((row) => row.person).sort(), ["@ben", "@nora"]);
  // A step that moves on, and one whose holder changes.
  assert.deepEqual(await w.said("lifecycle_steps_check", () => w.save(B, GRAPH.replace(",pending,Build", ",done,Build"), "b2")), [{ same: true, asks: 2, on: "save" }]);
  assert.deepEqual(await w.said("lifecycle_steps_check", () => w.save(A, OWNERS.replace("Nora Quill", "Keeper"), "a2")), [{ same: true, asks: 1, on: "save" }]);
});

test("each difference is counted, by its list and column, and no cell's words are logged", async (t) => {
  const w = await world(t);
  await w.save(A, OWNERS, "a1");
  const after = async (...changes) => {
    for (const change of changes) w.change(change);
    return (await w.said("lifecycle_steps_check", () => w.some()))[0];
  };
  const found = await after(
    "UPDATE ws_lifecycle_asks SET due = 5, prompt = 'secret words' WHERE bot = 'aide'",
    "UPDATE ws_lifecycle_asks SET since = since - 3600000 WHERE bot = 'keeper'",
    "UPDATE ws_lifecycle_unknown SET name = 'Someone Else'",
    "UPDATE ws_step_requests SET topic = 'secret words'",
    "INSERT INTO ws_lifecycle_asks (note_id, step, bot, path, project, step_name, roles, since) SELECT note_id, 'gone', bot, path, project, step_name, roles, since FROM ws_lifecycle_asks WHERE bot = 'aide'",
  );
  assert.deepEqual(found, {
    same: false, asks: 2, on: "look", since: 1,
    inbox: { missing: 1, extra: 0, columns: ["due", "prompt"] },
    unknown: { missing: 1, extra: 1, columns: [] },
    requests: { missing: 0, extra: 0, columns: ["topic"] },
  });
});

test("a list that differs alone is enough", async (t) => {
  const w = await world(t);
  await w.save(A, OWNERS, "a1");
  w.change("DELETE FROM ws_step_requests WHERE person = '@ben'");
  assert.deepEqual(await w.said("lifecycle_steps_check", w.some), [{ same: false, asks: 2, on: "look", requests: { missing: 0, extra: 1, columns: [] } }]);
});

test("a step's start stays what the save made of it, whoever is added and whatever the clock says", async (t) => {
  let at = Date.parse("2026-12-08T15:00:00Z");
  t.mock.method(Date, "now", () => at);
  const w = await world(t);
  // Done "today", with no hour: later than the save, so the start is the save's.
  const sheet = OWNERS.replace("2026-12-06T15:00:00Z", "2026-12-08").replace("Keeper; Nobody Here", "");
  await w.save(A, sheet, "a1");
  at += 26 * 3_600_000;
  assert.deepEqual(await w.said("lifecycle_steps_check", w.some), []);
  assert.deepEqual(await w.said("lifecycle_steps_check", () => w.save(A, OWNERS.replace("2026-12-06T15:00:00Z", "").replace("Check, twice", `${"x".repeat(119)}😀`), "a2")), [{ same: true, asks: 2, on: "save" }]);
  assert.deepEqual(await w.said("lifecycle_steps_check", () => w.save(A, OWNERS.replace("2026-12-06T15:00:00Z", "").replace("Nora Quill,Keeper; Nobody Here", "Keeper,"), "a3")), [{ same: true, asks: 1, on: "save" }], "whoever is left was asked later");
});

test("the look says on asks from before it was kept there when their step began waiting", async (t) => {
  const w = await world(t);
  await w.save(A, OWNERS, "a1");
  const starts = () => w.kept("ws_bot_asks").filter((row) => row.kind === "doc").map((row) => [row.bot, row.since]);
  const done = Date.parse("2026-12-06T15:00:00Z");
  assert.deepEqual(starts(), [["aide", done], ["keeper", done]]);
  w.change("UPDATE ws_bot_asks SET since = NULL");
  assert.deepEqual(await w.said("lifecycle_steps_check", w.some), [{ same: false, asks: 2, since: 2, on: "look" }]);
  assert.deepEqual(starts(), [["aide", done], ["keeper", done]]);
  // Moved to another bot's queue (`botHandover.js`), it is still that step's.
  const { noteId, inbox } = { noteId: w.kept("ws_lifecycle_files")[0].note_id, inbox: w.store.apps.of("projects").app.inbox() };
  w.change("UPDATE ws_bot_asks SET bot = 'other' WHERE bot = 'aide'");
  w.change("DELETE FROM ws_bot_asks WHERE bot = 'keeper'");
  assert.deepEqual([...inbox.waitedSince({ noteId })], [["lifecycle:qa", done]]);
  // Its names reach nobody any more, it is still open: the bot it was handed to keeps it.
  await w.save(A, OWNERS.replace("Nora Quill,Keeper; Nobody Here", "Nobody Here,"), "a2");
  assert.deepEqual(starts(), [["other", done]]);
  // The step closed, it leaves whoever has it, so asked again it starts again.
  await w.save(A, OWNERS.replace("Keeper; Nobody Here,,active", "Keeper; Nobody Here,,done"), "a3");
  assert.deepEqual(starts(), []);
  assert.deepEqual([...inbox.waitedSince({ noteId })], []);
});

test("two open steps of one sheet each keep their own start", async (t) => {
  let at = Date.now();
  t.mock.method(Date, "now", () => at);
  const w = await world(t);
  const first = at;
  await w.save(B, GRAPH, "b1");
  at += 3_600_000;
  await w.save(B, `${GRAPH}extra,Another,manual,Nora Quill,,pending,More,Done,\n`, "b2");
  const starts = new Map(w.kept("ws_bot_asks").filter((row) => row.kind === "doc").map((row) => [row.thread_key, row.since]));
  assert.deepEqual([starts.get("lifecycle:build"), starts.get("lifecycle:review"), starts.get("lifecycle:extra")], [first, first, at]);
});

test("the look over every sheet sees an inbox that moved since a save, counts them all, and rests after", async (t) => {
  const w = await world(t);
  await w.save(A, OWNERS, "a1");
  await w.save(B, GRAPH, "b1");
  await w.put(12, "areas/people/nora.md", "---\nkind: person\nname: Nora Quill\ndelegate: Keeper\n---\n", 3);
  await w.settle();
  const looked = await w.said("lifecycle_steps_looked", w.some);
  assert.deepEqual(looked, [{ sheets: 2, same: 1, unsure: 0 }]);
  assert.deepEqual(await w.said("lifecycle_steps_looked", w.some), [], "not again for hours");
});

/** The check alone over `count` sheets with no steps, each as the tables last read it; `start()` is the object starting again. */
async function looks(t, count, { sheets = () => new Map(), enabled = () => true } = {}) {
  const w = await world(t);
  const ids = Array.from({ length: count }, (_, n) => `n${String(n).padStart(2, "0")}`);
  for (const id of ids) w.store.sql.exec("INSERT INTO ws_lifecycle_files (note_id, path, etag, at, mode) VALUES (?, ?, 'e', 1, 'now')", id, `${id}/lifecycle.csv`);
  const clock = { now: 1_000 };
  const read = [];
  const start = () => stepsKept({
    db: appDb(w.store.sql), routing: { stepsOf: () => [], routed: () => ({ wanted: new Map(), unknown: [], own: [] }) },
    rows: { byNoteId: (id) => ({ path: `${id}/lifecycle.csv`, etag: "e" }), byPath: () => ({ etag: "e" }) },
    sheets: ([id]) => (read.push(id), sheets(id)), inbox: () => null, carry() {}, resting: () => () => false, rules: () => "now", enabled, now: () => clock.now,
  });
  return { ...w, ids, clock, read, start };
}
const blank = (id) => new Map([[id, { etag: "e", rows: [] }]]);

test("the look goes on where it stood after a restart, to the last sheet, then rests", async (t) => {
  const w = await looks(t, 23, { sheets: blank });
  const looked = await w.said("lifecycle_steps_looked", () => { for (let n = 0; n < 6; n += 1) w.start().some(); });
  assert.deepEqual(looked, [{ sheets: 23, same: 23, unsure: 0 }]);
  assert.deepEqual(w.read, w.ids, "each sheet once");
  w.clock.now += 6 * 3_600_000;
  w.start().some();
  assert.equal(w.read.length, 33, "and again hours later");
});

test("a sheet read under other rules is left to its next reading, and with the inbox off nothing is looked at", async (t) => {
  const w = await looks(t, 3, { sheets: blank });
  w.change("UPDATE ws_lifecycle_files SET mode = 'before' WHERE note_id = 'n00'");
  w.change("UPDATE ws_lifecycle_files SET etag = 'older' WHERE note_id = 'n01'");
  // Let go while its project was parked, which it no longer is.
  w.change("INSERT INTO ws_lifecycle_files (note_id, path, etag, at, mode) VALUES ('n03', 'n03/lifecycle.csv', 'e', 1, 'project-parked')");
  w.start().some();
  assert.deepEqual(w.read, ["n02"]);
  const off = await looks(t, 3, { enabled: () => false });
  off.start().some();
  assert.deepEqual(off.read, []);
});

test("a check that fails is told in the log and never to the save or the check-in, which don't try again at once", async (t) => {
  const w = await looks(t, 3, { sheets: () => { throw new RangeError("no"); } });
  const check = w.start();
  assert.deepEqual(await w.said("lifecycle_steps_check_failed", () => check.kept("n00", "n00/lifecycle.csv", false)), [{ error: "RangeError" }]);
  assert.deepEqual(await w.said("lifecycle_steps_check_failed", () => { check.some(); check.some(); }), [{ error: "RangeError" }]);
});

test("a parked project's sheet and an archived one ask nobody, from either", async (t) => {
  const w = await world(t);
  await w.save(A, OWNERS, "a1");
  await w.save(B, GRAPH, "b1");
  await w.put(15, "projects/a/about.md", "---\nstatus: parked\n---\n", 3);
  const move = (path) => w.store.rows.put([{ id: "row-42", noteId: "0199a000-0000-7000-8000-000000000042", path, kind: "file", etag: "b1", size: GRAPH.length, at: Date.now() }]);
  move("archive/b/lifecycle.csv");
  w.store.onTreeChange({ paths: null });
  await w.settle();
  assert.deepEqual(await w.said("lifecycle_steps_looked", () => w.call("ws.lifecycle.stale", {})), [{ sheets: 2, same: 2, unsure: 0 }]);
  assert.deepEqual(w.kept("ws_lifecycle_asks"), [], "both were let go");
});

test("a sheet the row index can't answer for is unsure, never the same", async (t) => {
  const w = await world(t);
  assert.deepEqual(await w.said("lifecycle_steps_check", () => w.save(A, `${OWNERS}qa,Again,verification,Keeper,,,active,,,,\n`, "a1")), [{ same: false, unsure: true, on: "save" }]);
});
