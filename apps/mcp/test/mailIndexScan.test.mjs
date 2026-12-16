// The Mail page's ask touches only notes with mail (`workspaceStore/mailIndex.js` `notes`). Dev, 2026-12-13: "it
// always randomly does not work or its super slow to load": every ask built and judged every note in the workspace,
// tens of thousands in a busy one, while bots asked the same object.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. The `m.summary IS NOT NULL OR …` filter dropped → "a note read once and holding no mail is never judged again"
//     fails.
//  2. The `NOT EXISTS (… later …)` clause dropped → "the later row at a path still wins" fails.
//  3. The saves since the mark dropped from `BUILT_NOTES` → "once whole, a save long after is still read" fails.
//  4. `!unseen` dropped from setting the mark → "a reader who may not see every note leaves the index unfinished"
//     fails.
//  5. The rescan dropped (`scan` only before the mark) → "a row that lands after its note's text is found" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { MARK_SLACK_MS, RESCAN_MS, workspaceMailIndex } from "../src/workspaceStore/mailIndex.js";
import { durableSqlite } from "./durableSqlite.mjs";

const id = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const MAIL = "# Hi\n\n```mail\n[2026-12-01 10:00] nora → workhorse: hello there\n```\n";

async function world(notes) {
  const { sql, transact } = durableSqlite();
  const clock = { at: Date.UTC(2026, 11, 13) };
  const store = { sql, transact, clock, objects: texObjects(sql, { now: () => clock.at }), rows: workspaceRows(sql) };
  store.rows.pinWorkspace("ws");
  store.rows.put([{ id: "f1", path: "areas", kind: "folder", at: 1 }, ...notes.map((note, n) => ({ id: `r${n}`, noteId: id(n), path: note.path, kind: "file", at: note.at ?? 2 + n, storageKey: `notes/${id(n)}.md` }))]);
  for (const [n, note] of notes.entries()) await store.objects.put(`notes/${id(n)}.md`, note.text);
  return { store, index: workspaceMailIndex(sql, store.objects) };
}

test("a note read once and holding no mail is never judged again", async () => {
  const { store, index } = await world([
    { path: "areas/a/mail/nora.md", text: MAIL },
    { path: "areas/a/plain.md", text: "# Plain\n\nno mail here" },
    { path: "areas/a/other.md", text: "# Other\n\nnone either" },
  ]);
  const first = [];
  assert.deepEqual(index.mail({}, (path) => (first.push(path), true)).mail.map((note) => note.path), ["areas/a/mail/nora.md"]);
  assert.equal(first.length, 3);
  // A save after the slack: asks now look from it, and the plain notes saved before it are not looked at.
  store.clock.at += 2 * MARK_SLACK_MS;
  await store.objects.put(`notes/${id(0)}.md`, `${MAIL}\n`);
  index.mail({}, () => true);
  const again = [];
  assert.deepEqual(index.mail({}, (path) => (again.push(path), true)).mail.map((note) => note.path), ["areas/a/mail/nora.md"]);
  assert.deepEqual(again, ["areas/a/mail/nora.md"]);
});

test("a note that gains mail is read again and listed", async () => {
  const { store, index } = await world([{ path: "areas/a/plain.md", text: "# Plain" }]);
  assert.deepEqual(index.mail({}, () => true).mail, []);
  await store.objects.put(`notes/${id(0)}.md`, MAIL);
  assert.deepEqual(index.mail({}, () => true).mail.map((note) => note.path), ["areas/a/plain.md"]);
});

test("the later row at a path still wins", async () => {
  const { index } = await world([
    { path: "areas/a/twice.md", text: MAIL, at: 5 },
    { path: "areas/a/twice.md", text: "# Now without mail", at: 9 },
  ]);
  assert.deepEqual(index.mail({}, () => true).mail, []);
  assert.deepEqual(index.mail({}, () => true).mail, []);
});

test("a note the reader may not see is never read for them", async () => {
  const { index } = await world([{ path: "areas/a/mail/nora.md", text: MAIL }]);
  assert.deepEqual(index.mail({}, () => false).mail, []);
  assert.deepEqual(index.mail({}, () => true).mail.map((note) => note.path), ["areas/a/mail/nora.md"]);
});

test("once whole, a save long after is still read: a note that gains mail a day later is listed", async () => {
  const { store, index } = await world([{ path: "areas/a/mail/nora.md", text: MAIL }, { path: "areas/a/plain.md", text: "# Plain" }]);
  index.mail({}, () => true);
  store.clock.at += 24 * 60 * 60 * 1000;
  await store.objects.put(`notes/${id(1)}.md`, MAIL);
  assert.deepEqual(index.mail({}, () => true).mail.map((note) => note.path).sort(), ["areas/a/mail/nora.md", "areas/a/plain.md"]);
});

test("a reader who may not see every note leaves the index unfinished, so an owner's ask still reads them", async () => {
  const { store, index } = await world([{ path: "areas/a/mail/nora.md", text: MAIL }, { path: "private/x.md", text: MAIL }]);
  const member = (path) => !path.startsWith("private/");
  assert.deepEqual(index.mail({}, member).mail.map((note) => note.path), ["areas/a/mail/nora.md"]);
  // A day of other saves and member asks: the private note is still unread, so it is still looked for.
  store.clock.at += 24 * 60 * 60 * 1000;
  await store.objects.put(`notes/${id(0)}.md`, `${MAIL}\n`);
  index.mail({}, member);
  assert.deepEqual(index.mail({}, () => true).mail.map((note) => note.path).sort(), ["areas/a/mail/nora.md", "private/x.md"]);
});

test("a row that lands after its note's text is found by the next whole walk, within RESCAN_MS", async () => {
  const { store, index } = await world([{ path: "areas/a/mail/nora.md", text: MAIL }]);
  const LATE = "0199a000-0000-7000-8000-0000000000ff";
  await store.objects.put(`notes/${LATE}.md`, MAIL);
  index.mail({}, () => true);
  store.clock.at += 24 * 60 * 60 * 1000;
  await store.objects.put(`notes/${id(0)}.md`, `${MAIL}\n`);
  index.mail({}, () => true);
  store.rows.put([{ id: "late", noteId: LATE, path: "areas/a/late.md", kind: "file", at: 50, storageKey: `notes/${LATE}.md` }]);
  // Between walks it is not looked for: no save marks it.
  assert.deepEqual(index.mail({}, () => true).mail.map((note) => note.path), ["areas/a/mail/nora.md"]);
  const later = workspaceMailIndex(store.sql, store.objects, { now: () => Date.now() + RESCAN_MS });
  assert.deepEqual(later.mail({}, () => true).mail.map((note) => note.path).sort(), ["areas/a/late.md", "areas/a/mail/nora.md"]);
});
