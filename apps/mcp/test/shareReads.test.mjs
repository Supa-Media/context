// The workspace object's share reads (src/workspaceStore/serveShares.js): `ws.share.entry` finds the one live row of a
// kind that holds a note id, and `ws.share.list` answers the grant set a share dialog shows for a path, its own or the
// nearest folder's that has a setting. Both are unfiltered, served only on home `object`, and read nothing but the
// object's own rows and access set. Proves: an entry is found; two live rows and a gone row, a wrong kind, and a
// missing id answer null; a share list shows its own setting, skips a folder with none, takes the nearest folder that
// has one, and answers row null, nulls with no access set, and nothing on a home that is not the object; other ops
// are not this module's.
//
// Sabotage, each confirmed to fail here: count gone rows in liveByNoteId (the gone-row test fails), drop the
// nearest-first order in ancestorsNearestFirst (the inherited test fails), and answer a live row's path when two hold
// the id (the duplicate test fails).
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { shareCall } from "../src/workspaceStore/serveShares.js";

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
      if (/^\s*SELECT/i.test(query)) {
        const all = statement.all(...binds);
        return { toArray: () => all };
      }
      statement.run(...binds);
      return { toArray: () => [] };
    },
  };
}

// Fake identifiers only.
const ID = (n) => `0199b000-0000-7000-8000-${String(n).padStart(12, "0")}`;

function objectWith(home = "object") {
  const sql = durableSql();
  const store = { objects: texObjects(sql), rows: workspaceRows(sql), access: workspaceAccess(sql) };
  if (home !== null) store.rows.setHome(home);
  const call = async (op, fields = {}) => {
    const response = await serveWorkspaceStore(store, new Request("https://ws/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ ...fields, workspaceId: "w1" }) }));
    return { status: response.status, body: await response.json() };
  };
  return { store, call };
}

/** A pushed access set, `{token, kind, path, base, grantees}` per record. */
function setOf(records) {
  return { version: 5, rows: records, pending: [], accounts: false, sealsChats: false, moving: 0 };
}

test("ws.share.entry finds the one live row of the kind holding the note id", { skip }, async () => {
  const object = objectWith();
  object.store.rows.put([{ id: "r1", noteId: ID(1), path: "1-projects/open.md", kind: "file", at: 10 }]);
  assert.deepEqual((await object.call("ws.share.entry", { noteId: ID(1), kind: "file" })).body, { served: true, path: "1-projects/open.md" });
});

test("ws.share.entry answers null for two live rows holding the id, and ignores a gone row", { skip }, async () => {
  const object = objectWith();
  object.store.rows.put([
    { id: "r1", noteId: ID(1), path: "a.md", kind: "file", at: 10 },
    { id: "r2", noteId: ID(1), path: "b.md", kind: "file", at: 10 },
  ]);
  assert.deepEqual((await object.call("ws.share.entry", { noteId: ID(1), kind: "file" })).body, { served: true, path: null });

  // One of the two is gone: the one live row answers.
  object.store.rows.remove(["r2"], 20);
  assert.deepEqual((await object.call("ws.share.entry", { noteId: ID(1), kind: "file" })).body, { served: true, path: "a.md" });

  // Only a gone row holds an id: none.
  object.store.rows.remove(["r1"], 30);
  assert.deepEqual((await object.call("ws.share.entry", { noteId: ID(1), kind: "file" })).body, { served: true, path: null });
});

test("ws.share.entry answers null for a row of the other kind, and for an id no row holds", { skip }, async () => {
  const object = objectWith();
  object.store.rows.put([{ id: "f1", noteId: ID(2), path: "clients", kind: "folder", at: 10 }]);
  assert.deepEqual((await object.call("ws.share.entry", { noteId: ID(2), kind: "file" })).body, { served: true, path: null });
  assert.deepEqual((await object.call("ws.share.entry", { noteId: ID(2), kind: "folder" })).body, { served: true, path: "clients" });
  assert.deepEqual((await object.call("ws.share.entry", { noteId: ID(9), kind: "file" })).body, { served: true, path: null });
});

test("ws.share.entry refuses a bad noteId or kind", { skip }, async () => {
  const object = objectWith();
  assert.equal((await object.call("ws.share.entry", { noteId: "", kind: "file" })).status, 422);
  assert.equal((await object.call("ws.share.entry", { noteId: ID(1), kind: "link" })).status, 422);
});

test("the share reads answer served false when the notes do not live in the object", { skip }, async () => {
  const object = objectWith("bucket");
  object.store.rows.put([{ id: "r1", noteId: ID(1), path: "a.md", kind: "file", at: 10 }]);
  assert.deepEqual((await object.call("ws.share.entry", { noteId: ID(1), kind: "file" })).body, { served: false });
  assert.deepEqual((await object.call("ws.share.list", { path: "a.md" })).body, { served: false });
});

test("ws.share.list shows a row's own setting, and nothing inherited", { skip }, async () => {
  const object = objectWith();
  object.store.rows.put([
    { id: "f1", noteId: ID(3), path: "projects", kind: "folder", at: 10 },
    { id: "r1", noteId: ID(4), path: "projects/plan.md", kind: "file", at: 10 },
  ]);
  object.store.access.put(
    setOf([
      { token: ID(4), kind: "file", path: "projects/plan.md", base: "private", grantees: [{ kind: "user", id: "user-u1", role: "view" }] },
      { token: ID(3), kind: "folder", path: "projects", base: "team", grantees: [] },
    ]),
  );
  assert.deepEqual((await object.call("ws.share.list", { path: "projects/plan.md" })).body, {
    served: true,
    row: { kind: "file", noteId: ID(4) },
    own: { base: "private", grantees: [{ kind: "user", id: "user-u1", role: "view" }] },
    inherited: null,
  });
});

test("ws.share.list takes the nearest folder with a setting, skipping one with none", { skip }, async () => {
  const object = objectWith();
  object.store.rows.put([
    { id: "fa", noteId: ID(10), path: "a", kind: "folder", at: 10 },
    { id: "fab", noteId: ID(11), path: "a/b", kind: "folder", at: 10 },
    { id: "fabc", noteId: ID(12), path: "a/b/c", kind: "folder", at: 10 },
    { id: "r1", noteId: ID(13), path: "a/b/c/note.md", kind: "file", at: 10 },
  ]);
  // `a/b/c` has no setting (no base, no grantees); `a/b` has one; `a` has one too, but the nearest wins.
  object.store.access.put(
    setOf([
      { token: ID(11), kind: "folder", path: "a/b", base: null, grantees: [{ kind: "group", id: "team-a", role: "view" }] },
      { token: ID(10), kind: "folder", path: "a", base: "team", grantees: [] },
      { token: ID(12), kind: "folder", path: "a/b/c", base: null, grantees: [] },
    ]),
  );
  assert.deepEqual((await object.call("ws.share.list", { path: "a/b/c/note.md" })).body, {
    served: true,
    row: { kind: "file", noteId: ID(13) },
    own: null,
    inherited: { path: "a/b", base: null, grantees: [{ kind: "group", id: "team-a", role: "view" }] },
  });
  // With the nearer folder's setting removed, the walk reaches `a`.
  object.store.access.put({ ...setOf([{ token: ID(10), kind: "folder", path: "a", base: "team", grantees: [] }]), version: 6 });
  assert.deepEqual((await object.call("ws.share.list", { path: "a/b/c/note.md" })).body.inherited, { path: "a", base: "team", grantees: [] });
});

test("ws.share.list answers row null for a path with no live row", { skip }, async () => {
  const object = objectWith();
  object.store.rows.put([{ id: "r1", noteId: ID(1), path: "gone.md", kind: "file", at: 10 }]);
  object.store.rows.remove(["r1"], 20);
  assert.deepEqual((await object.call("ws.share.list", { path: "gone.md" })).body, { served: true, row: null });
  assert.deepEqual((await object.call("ws.share.list", { path: "never.md" })).body, { served: true, row: null });
});

test("ws.share.list answers nulls when no access set is held", { skip }, async () => {
  const object = objectWith();
  object.store.rows.put([{ id: "r1", noteId: ID(1), path: "a.md", kind: "file", at: 10 }]);
  assert.deepEqual((await object.call("ws.share.list", { path: "a.md" })).body, { served: true, row: { kind: "file", noteId: ID(1) }, own: null, inherited: null });
});

test("ws.share.settings names every live row with a setting, and the sealed chat homes, never who wrote a grant", { skip }, async () => {
  const object = objectWith();
  assert.deepEqual((await object.call("ws.share.settings")).body, { served: false }, "no access set is held yet");
  object.store.rows.put([
    { id: "f1", noteId: ID(1), path: "clients", kind: "folder", at: 10 },
    { id: "r1", noteId: ID(2), path: "clients/plan.md", kind: "file", at: 10 },
    { id: "r2", noteId: ID(3), path: "clients/gone.md", kind: "file", at: 10 },
  ]);
  object.store.access.put(
    setOf([
      { token: ID(1), kind: "folder", path: "clients", base: "team", grantees: [] },
      { token: ID(2), kind: "file", path: "clients/plan.md", base: "private", grantees: [{ kind: "user", id: "user-u1", role: "view", grantedBy: "user-u2", grantedAt: 5 }] },
      { token: ID(3), kind: "file", path: "clients/gone.md", base: "private", grantees: [] },
    ]),
  );
  object.store.rows.remove(["r2"], 20);
  assert.deepEqual((await object.call("ws.share.settings")).body, {
    served: true,
    rows: [
      { noteId: ID(1), kind: "folder", path: "clients", base: "team", grantees: [] },
      { noteId: ID(2), kind: "file", path: "clients/plan.md", base: "private", grantees: [{ kind: "user", id: "user-u1", role: "view" }] },
      { noteId: "sealed-chats", kind: "folder", sealed: true, path: "tex/groups", base: null, grantees: [] },
    ],
  });
  assert.deepEqual((await objectWith("bucket").call("ws.share.settings")).body, { served: false });
});

test("ws.share.settings gives no list while a change to it is still landing", { skip }, async () => {
  const object = objectWith();
  object.store.access.put(setOf([]));
  object.store.marks = { behind: () => true };
  assert.deepEqual((await object.call("ws.share.settings")).body, { served: false, behind: true });
  object.store.marks = { behind: () => false };
  assert.equal((await object.call("ws.share.settings")).body.served, true);
});

test("shareCall answers null for any other op, and refuses a bad path", { skip }, async () => {
  const object = objectWith();
  assert.equal(shareCall(object.store, "ws.access.state", {}), null);
  assert.equal(shareCall(object.store, "ws.rows.resolve", {}), null);
  await assert.rejects(async () => shareCall(object.store, "ws.share.list", { path: "" }), /names its path/);
});
