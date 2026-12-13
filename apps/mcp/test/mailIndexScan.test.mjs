// The Mail page's ask touches only notes with mail (`workspaceStore/mailIndex.js` `notes`). Dev, 2026-12-13: "it
// always randomly does not work or its super slow to load": every ask built and judged every note in the workspace,
// tens of thousands in a busy one, while bots asked the same object.
//
// Sabotage, confirmed (applied, run, named case failing, reverted):
//  1. The `m.summary IS NOT NULL OR …` filter dropped → "a note read once and holding no mail is never judged again"
//     fails.
//  2. The `NOT EXISTS (… later …)` clause dropped → "the later row at a path still wins" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceMailIndex } from "../src/workspaceStore/mailIndex.js";
import { durableSqlite } from "./durableSqlite.mjs";

const id = (n) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const MAIL = "# Hi\n\n```mail\n[2026-12-01 10:00] nora → workhorse: hello there\n```\n";

async function world(notes) {
  const { sql, transact } = durableSqlite();
  const store = { sql, transact, objects: texObjects(sql), rows: workspaceRows(sql) };
  store.rows.pinWorkspace("ws");
  store.rows.put([{ id: "f1", path: "areas", kind: "folder", at: 1 }, ...notes.map((note, n) => ({ id: `r${n}`, noteId: id(n), path: note.path, kind: "file", at: note.at ?? 2 + n, storageKey: `notes/${id(n)}.md` }))]);
  for (const [n, note] of notes.entries()) await store.objects.put(`notes/${id(n)}.md`, note.text);
  return { store, index: workspaceMailIndex(sql, store.objects) };
}

test("a note read once and holding no mail is never judged again", async () => {
  const { index } = await world([
    { path: "areas/a/mail/nora.md", text: MAIL },
    { path: "areas/a/plain.md", text: "# Plain\n\nno mail here" },
    { path: "areas/a/other.md", text: "# Other\n\nnone either" },
  ]);
  const first = [];
  assert.deepEqual(index.mail({}, (path) => (first.push(path), true)).mail.map((note) => note.path), ["areas/a/mail/nora.md"]);
  assert.equal(first.length, 3);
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
