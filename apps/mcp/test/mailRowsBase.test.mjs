// Agent Mail's base (SUPA-292): the tables, the off switch, the seams and the made-up mail every part tests against.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. `if (!enabled) return null` dropped from `workspaceMailRows` → "off by default: no table is made" fails.
//  2. The memo in `visibleNotes` keyed on nothing (always re-asked) → "a note is judged once per call" fails.
//  3. `changeOf` letting a change with no thread through → "a change that names no thread is not one" fails.
//  4. The `try` around a listener dropped → "a listener that throws stops nothing" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { durableSqlite } from "./durableSqlite.mjs";
import { MAIL_ROW_TABLES, PAGE, ensureMailRows } from "../src/workspaceStore/mailRows/schema.js";
import { mailRowsEnabled, mailRowsOn } from "../src/workspaceStore/mailRows/switch.js";
import { mailChanges, visibleNotes } from "../src/workspaceStore/mailRows/seams.js";
import { seedMail, seedNoteId } from "../src/workspaceStore/mailRows/seed.js";
import { MAIL_ROW_OPS, isMailRowOp, serveMailRows, workspaceMailRows } from "../src/workspaceStore/mailRows/index.js";
import { askCounts } from "../src/workspaceStore/mailRows/reads.js";
import { mailSockets } from "../src/workspaceStore/mailRows/live.js";

const all = (cursor) => cursor.toArray();
const tables = (sql) => all(sql.exec("SELECT name FROM sqlite_master WHERE name LIKE 'ws_mail_%' AND type = 'table' AND name NOT LIKE 'ws_mail_words_%' ORDER BY name")).map((row) => row.name);

test("off by default: no table is made, and every op answers not served", () => {
  const { sql } = durableSqlite();
  for (const env of [undefined, {}, { CONTEXT_MAIL_ROWS: "off" }, { CONTEXT_MAIL_ROWS: "1" }]) {
    assert.equal(mailRowsOn(env), false);
    assert.equal(workspaceMailRows(sql, env), null);
  }
  assert.equal(mailRowsEnabled(sql), false);
  assert.deepEqual(tables(sql).filter((name) => Object.values(MAIL_ROW_TABLES).includes(name)), []);
  for (const op of Object.values(MAIL_ROW_OPS)) assert.deepEqual(serveMailRows({ mailRows: null }, op, {}, null), { served: false });
});

test("on: the tables are made once, and the parts are joined", () => {
  const { sql } = durableSqlite();
  const side = workspaceMailRows(sql, { CONTEXT_MAIL_ROWS: " On " });
  assert.notEqual(side, null);
  assert.equal(mailRowsEnabled(sql), true);
  assert.deepEqual(tables(sql), Object.values(MAIL_ROW_TABLES).sort());
  ensureMailRows(sql);
  side.noted("notes/x.md", { created: true, changed: true, etag: "e", bytes: new Uint8Array() });
  side.removed("notes/x.md");
  side.treeChanged({ paths: [] });
  assert.notEqual(side.wake(), null, "notes saved before are still to be read");
  assert.equal(side.current("x"), null);
  assert.equal(isMailRowOp("ws.mailrows.ask"), true);
  assert.equal(isMailRowOp("ws.mail.threads"), false);
  // With nobody to judge for, the caller falls back.
  assert.deepEqual(serveMailRows({ mailRows: side }, MAIL_ROW_OPS.ASK, { ask: "chats" }, null), { served: false });
  assert.deepEqual(askCounts({}, null), { you: 0, directs: 0, team: 0 });
});

test("the live update's stand-in takes no socket and owns none", () => {
  const live = mailSockets({}, null, {});
  assert.equal(live.accept(new Request("https://object/mail")).status, 404);
  assert.equal(live.owns({}), false);
  live.changed({});
  live.recheck();
});

test("made-up mail: the same seed makes the same rows, at the size asked for", () => {
  const one = durableSqlite().sql;
  const two = durableSqlite().sql;
  const made = seedMail(one, { times: 1 });
  seedMail(two, { times: 1 });
  assert.equal(made.notes.length, 84);
  assert.equal(made.threads, 84 * 20);
  const count = (sql, table) => all(sql.exec(`SELECT COUNT(*) AS n FROM ${table}`))[0].n;
  assert.equal(count(one, MAIL_ROW_TABLES.threads), made.threads);
  assert.equal(count(one, MAIL_ROW_TABLES.messages), made.messages);
  assert.equal(count(one, MAIL_ROW_TABLES.notes), 84);
  assert.equal(count(one, MAIL_ROW_TABLES.sides), 168);
  const dump = (sql) => JSON.stringify(all(sql.exec(`SELECT * FROM ${MAIL_ROW_TABLES.threads} ORDER BY id`)));
  assert.equal(dump(one), dump(two));
  // Every message belongs to a thread of its own note, and every thread's count is its messages.
  assert.equal(all(one.exec(`SELECT COUNT(*) AS n FROM ${MAIL_ROW_TABLES.messages} m JOIN ${MAIL_ROW_TABLES.threads} t ON t.id = m.thread WHERE t.note_id != m.note_id`))[0].n, 0);
  assert.equal(all(one.exec(`SELECT COUNT(*) AS n FROM ${MAIL_ROW_TABLES.threads} t WHERE t.count != (SELECT COUNT(*) FROM ${MAIL_ROW_TABLES.messages} m WHERE m.thread = t.id)`))[0].n, 0);
  // A note's row carries its newest time and its open threads.
  assert.equal(all(one.exec(`SELECT COUNT(*) AS n FROM ${MAIL_ROW_TABLES.notes} n WHERE n.last_at != (SELECT MAX(last_at) FROM ${MAIL_ROW_TABLES.threads} t WHERE t.note_id = n.note_id) OR n.open != (SELECT COUNT(*) FROM ${MAIL_ROW_TABLES.threads} t WHERE t.note_id = n.note_id AND t.state != 'closed')`))[0].n, 0);
  // The words are found by the message's own number.
  const hit = all(one.exec(`SELECT m.id FROM ${MAIL_ROW_TABLES.words} w JOIN ${MAIL_ROW_TABLES.messages} m ON m.seq = w.rowid WHERE ${MAIL_ROW_TABLES.words} MATCH 'merged' ORDER BY w.rowid DESC LIMIT ?`, PAGE));
  assert.equal(hit.length, PAGE);
});

test("made-up mail at ten times: a chat's newest threads come off an index, never a scan", () => {
  const { sql } = durableSqlite();
  const made = seedMail(sql, { times: 10, threads: 6 });
  assert.equal(made.notes.length, 840);
  const plan = all(sql.exec(`EXPLAIN QUERY PLAN SELECT id FROM ${MAIL_ROW_TABLES.threads} WHERE chat = ? ORDER BY last_at DESC, id DESC LIMIT ${PAGE}`, made.notes[3].chat)).map((row) => row.detail).join(" | ");
  assert.match(plan, /USING (COVERING )?INDEX ws_mail_threads_chat/);
  assert.doesNotMatch(plan, /SCAN|TEMP B-TREE/);
  const chats = all(sql.exec(`EXPLAIN QUERY PLAN SELECT note_id FROM ${MAIL_ROW_TABLES.notes} ORDER BY last_at DESC, note_id DESC LIMIT ${PAGE}`)).map((row) => row.detail).join(" | ");
  assert.doesNotMatch(chats, /TEMP B-TREE/);
});

test("a note is judged once per call, live, and a note with no row is not seen", () => {
  const asked = [];
  const rows = new Map([[seedNoteId(0), { path: "a.md" }], [seedNoteId(1), { path: "b.md" }]]);
  const visible = visibleNotes((row) => (asked.push(row.path), row.path === "a.md"), (noteId) => rows.get(noteId) ?? null);
  assert.equal(visible.sees(seedNoteId(0)), true);
  assert.equal(visible.sees(seedNoteId(0)), true);
  assert.equal(visible.sees(seedNoteId(1)), false);
  assert.equal(visible.sees(seedNoteId(2)), false);
  assert.equal(visible.sees(""), false);
  assert.equal(visible.sees(null), false);
  assert.deepEqual(asked, ["a.md", "b.md"]);
  // A judge that answers anything but true sees nothing.
  assert.equal(visibleNotes(() => "yes", (noteId) => rows.get(noteId)).sees(seedNoteId(0)), false);
});

test("a change that names no thread is not one, and a listener that throws stops nothing", () => {
  const changes = mailChanges();
  const heard = [];
  changes.listen(() => {
    throw new Error("boom");
  });
  const stop = changes.listen((change) => heard.push(change));
  const good = { note_id: "n1", chat: "ada--bao", threads: ["n1:t_1", "n1:t_1", ""], at: 5, what: "message", text: "never passed on" };
  assert.equal(changes.changed(good), true);
  assert.deepEqual(heard, [{ note_id: "n1", chat: "ada--bao", threads: ["n1:t_1"], at: 5, what: "message" }]);
  for (const bad of [null, {}, { ...good, threads: [] }, { ...good, what: "words" }, { ...good, at: "now" }, { ...good, chat: "" }]) assert.equal(changes.changed(bad), false);
  // A read mark carries whose it is; nothing else does.
  changes.changed({ ...good, what: "seen", person: "user-1" });
  changes.changed({ ...good, person: "user-1" });
  assert.equal(heard[1].person, "user-1");
  assert.equal("person" in heard[2], false);
  stop();
  changes.changed(good);
  assert.equal(heard.length, 3);
});

test("a save tells its listener the bytes and the version in the write's own step, and a delete tells it the key", async () => {
  const { texObjects } = await import("../src/texStore/objects.js");
  const { sql } = durableSqlite();
  const heard = [];
  const objects = texObjects(sql, { onPut: (key, change) => heard.push(["put", key, change.created, change.changed, change.etag, new TextDecoder().decode(change.bytes)]), onDelete: (key) => heard.push(["delete", key]) });
  const first = await objects.put("notes/a.md", "one");
  await objects.put("notes/a.md", "one");
  objects.delete(["notes/a.md", "notes/missing.md"]);
  assert.deepEqual(heard, [["put", "notes/a.md", true, true, first.etag, "one"], ["put", "notes/a.md", false, false, first.etag, "one"], ["delete", "notes/a.md"], ["delete", "notes/missing.md"]]);
  // A listener that throws never fails the write or the delete.
  const loud = texObjects(durableSqlite().sql, { onPut: () => { throw new Error("no"); }, onDelete: () => { throw new Error("no"); } });
  await loud.put("notes/b.md", "two");
  loud.delete("notes/b.md");
  assert.equal(loud.head("notes/b.md"), null);
});
