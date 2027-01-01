/**
 * The free managed tier's note cap, end to end through the worker.
 *
 * `noteCap.test.mjs` proves the wrapper. This proves it is *wired*: the
 * binding's `noteCap` reaches `storeForBinding`, the workspace's object counts
 * its notes, a tool call that would add a note is refused with the sentence
 * that says what still works, and the things the cap must never touch —
 * editing, moving, archiving — still work on a full context. And that a
 * context without a cap is not capped at all, which is every context that is
 * not on the free tier.
 *
 * Sabotage (2027-01-01, reverted): `sessionStore.js` passing no `noteCount`:
 * "a full workspace refuses" fails. The wrapper's own rules for an edit and a
 * move are `noteCap.test.mjs`'s: the object makes both without this store.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { SLUG, frontDoorWorld, liveAt, post, skip } from "./frontDoorWorld.mjs";
import { withBucket } from "./noteWriteWorld.mjs";

const call = async (w, name, args) => {
  const response = await post(w, `/@${SLUG}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const { result } = await response.json();
  return { text: result?.content?.[0]?.text ?? "", isError: result?.isError === true };
};

/** What the workspace holds before anything is written. */
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }, { prefix: "archive", visibility: "team" }], notes: [] };
const key = (n) => `0199a000-0000-7000-8000-00000000000${n}`;
const NOTES = [["areas/one.md", key(1)], ["areas/two.md", key(2)]];
const HELD = NOTES.length;
const world = async (noteCap = null) => {
  const w = await frontDoorWorld({
    noteCap,
    clientId: "claude",
    scopes: ["context:read", "context:write", "context:private"],
    backfilled: true,
    rules: RULES,
    rows: [
      { id: "d-areas", path: "areas", kind: "folder", at: 1 },
      { id: "d-archive", path: "archive", kind: "folder", at: 1 },
      ...NOTES.map(([path, id]) => ({ id, noteId: id, path, kind: "file", at: 2, storageKey: `notes/${id}.md`, etag: `e-${id}` })),
    ],
    bodies: NOTES.map(([path, id]) => [`notes/${id}.md`, `# ${path}\n`]),
  });
  // The object decides moves once it holds the access set its rules were rendered from.
  const held = (path) => ({ token: `d-${path}`, kind: "folder", path, base: "team", grantees: [] });
  w.object.store.access.put({ version: 1, rows: [held("areas"), held("archive")], pending: [], accounts: true, sealsChats: false, moving: 0 });
  w.object.store.access.mint(1);
  return w;
};

test("a workspace with no cap takes a new note", { skip }, withBucket(async () => {
  const w = await world();
  const made = await call(w, "write_note", { path: "areas/new.md", content: "new" });
  assert.equal(made.isError, false, made.text);
  assert.ok(liveAt(w, "areas/new.md"));
}));

test("a full workspace refuses a new note, and says what still works and how to get more room", { skip }, withBucket(async () => {
  const w = await world(HELD);
  const refused = await call(w, "write_note", { path: "areas/new.md", content: "new" });
  assert.equal(refused.isError, true, refused.text);
  assert.equal(liveAt(w, "areas/new.md"), null);
  assert.match(refused.text, /free plan/);
  assert.match(refused.text, /exported/);
  assert.match(refused.text, /level up/);
  assert.ok(!refused.text.includes("areas/new.md"), "the refused note is not named");
}));

test("a full workspace still edits, moves and archives what it has, and a note gone makes room", { skip }, withBucket(async () => {
  const w = await world(HELD);
  const read = await call(w, "read_note", { path: "areas/two.md" });
  const etag = /^etag: (\S+)/m.exec(read.text)?.[1];
  const edited = await call(w, "write_note", { path: "areas/two.md", content: "# Two, edited\n", expected_etag: etag });
  assert.equal(edited.isError, false, edited.text);
  const moved = await call(w, "move_note", { source: "areas/two.md", destination: "areas/three.md" });
  assert.equal(moved.isError, false, moved.text);
  assert.ok(liveAt(w, "areas/three.md"));
  const archived = await call(w, "archive_note", { path: "areas/three.md" });
  assert.equal(archived.isError, false, archived.text);

  // Every live note but one goes, whatever the tools above logged, so the next request counts room for one.
  const { rows, sql } = w.object.store;
  const live = sql.exec("SELECT id, path FROM ws_rows WHERE gone = 0 AND kind = 'file'").toArray();
  rows.remove(live.filter(({ path }) => path !== "areas/one.md").map(({ id }) => id), Date.now());
  const after = await call(w, "write_note", { path: "areas/new.md", content: "new" });
  assert.equal(after.isError, false, after.text);
  assert.ok(liveAt(w, "areas/new.md"));
}));
