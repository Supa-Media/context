// An outsider's grant judged by the workspace object (src/workspaceStore/grantView.js, `ws.grants.view`): the row a
// grant reaches, the names it gives and whether it gives edit, from the object's own grant rows and guest rules, so a
// grant the owner took back is refused at once. Proves: a view grant and an edit grant on a note; an email grant by a
// confirmed address in any case; a folder grant lists only what the guest may see (a private subfolder and a note held
// back by name are absent); a revoked grant is refused at once; held rules narrower than the grant rows still refuse
// (both must agree); a member, a stranger, a missing path and a held-back note answer the same `view: null`; a note id
// two live rows hold names neither; nothing is served before both homes are `object`, with no access set or no guest
// rules held; and the object refuses a call that names another workspace.
//
// Sabotage, each confirmed to fail here: dropping the member check in grantViewAnswer (the member test fails), judging
// by the held rules alone or by the rendered rules alone (the both-must-agree test fails either way), letting any note
// row govern a path (the edit test's folder case fails), and listing children without `sees` (the folder test fails).
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { grantViewAnswer } from "../src/workspaceStore/grantView.js";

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
const ID = (n) => `0199c000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const OUTSIDER = "uOutsider1";
const MEMBER = "uMember1";
const STRANGER = "uStranger1";

const ROWS = [
  { id: "f1", noteId: ID(1), path: "clients", kind: "folder" },
  { id: "n2", noteId: ID(2), path: "clients/acme.md", kind: "file" },
  { id: "n3", noteId: ID(3), path: "clients/held.md", kind: "file" },
  { id: "f4", noteId: ID(4), path: "clients/private", kind: "folder" },
  { id: "n5", noteId: ID(5), path: "clients/private/secret.md", kind: "file" },
  { id: "n6", noteId: ID(6), path: "plans/q1.md", kind: "file" },
  { id: "n7", noteId: ID(7), path: "plans/edit.md", kind: "file" },
  { id: "n8", noteId: ID(8), path: "plans/mailed.md", kind: "file" },
  { id: "n9", noteId: ID(9), path: "team/notes.md", kind: "file" },
];

/** The grant rows: a folder to the outsider, a held-back note and a private subfolder in it, a note to view, one to edit, one by address. */
const RECORDS = (version = 5, { revokeQ1 = false } = {}) => ({
  version,
  rows: [
    { token: ID(1), kind: "folder", path: "clients", base: null, grantees: [{ kind: "user", id: OUTSIDER, role: "view" }] },
    { token: ID(3), kind: "file", path: "clients/held.md", base: "private", grantees: [] },
    { token: ID(4), kind: "folder", path: "clients/private", base: "private", grantees: [] },
    { token: ID(6), kind: "file", path: "plans/q1.md", base: null, grantees: revokeQ1 ? [] : [{ kind: "user", id: OUTSIDER, role: "view" }] },
    { token: ID(7), kind: "file", path: "plans/edit.md", base: null, grantees: [{ kind: "user", id: OUTSIDER, role: "edit" }] },
    { token: ID(8), kind: "file", path: "plans/mailed.md", base: null, grantees: [{ kind: "email", id: "outsider@example.test", role: "view" }] },
    { token: ID(9), kind: "folder", path: "team", base: "team", grantees: [] },
  ].filter((row) => !(revokeQ1 && row.grantees.length === 0 && row.base === null)),
  pending: [],
  accounts: false,
  sealsChats: false,
  moving: 0,
});

function objectWith({ home = "object", accessHome = "object", set = RECORDS(), rules = true } = {}) {
  const sql = durableSql();
  const store = { sql, objects: texObjects(sql), rows: workspaceRows(sql), access: workspaceAccess(sql), members: workspaceMembers(sql) };
  store.rows.setHome(home);
  store.members.setHome(accessHome);
  store.rows.pinWorkspace("w1");
  store.rows.put(ROWS.map((row) => ({ ...row, at: 10 })));
  store.members.put("members", [{ userId: MEMBER, personalWorkspaceId: "pMember1", role: "editor", groups: [], at: 10 }]);
  if (set !== null) {
    store.access.put(set);
    if (rules) store.rows.putRules(store.access.render("guest"), "guest");
  }
  const call = async (op, fields = {}, workspaceId = "w1") => {
    const response = await serveWorkspaceStore(
      store,
      new Request("https://ws/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ ...fields, workspaceId }) }),
    );
    return { status: response.status, body: await response.json() };
  };
  const view = (fields) => grantViewAnswer(store, { userId: OUTSIDER, emails: [], ...fields });
  return { store, call, view };
}

test("a view grant on a note reaches it, by path and by note id, without edit", { skip }, async () => {
  const object = objectWith();
  const byPath = await object.view({ path: "plans/q1.md" });
  assert.equal(byPath.served, true);
  assert.equal(byPath.view.path, "plans/q1.md");
  assert.equal(byPath.view.kind, "file");
  assert.equal(byPath.view.noteId, ID(6));
  assert.deepEqual(byPath.view.names.includes(`@#${ID(6)}`), true);
  assert.equal(byPath.view.mayEdit, false);
  const byId = await object.view({ noteId: ID(6) });
  assert.equal(byId.view.path, "plans/q1.md");
});

test("an edit grant gives edit on its own note, and a folder's view grant gives none under it", { skip }, async () => {
  const object = objectWith();
  assert.equal((await object.view({ path: "plans/edit.md" })).view.mayEdit, true);
  assert.equal((await object.view({ path: "clients/acme.md" })).view.mayEdit, false);
});

test("an email grant reaches the reader by a confirmed address, in any case, and not without it", { skip }, async () => {
  const object = objectWith();
  assert.equal((await object.view({ path: "plans/mailed.md", emails: ["Outsider@Example.test"] })).view.path, "plans/mailed.md");
  assert.equal((await object.view({ path: "plans/mailed.md", emails: [] })).view, null);
});

test("a folder grant lists only what the guest may see inside it", { skip }, async () => {
  const object = objectWith();
  const answer = await object.view({ path: "clients", list: true });
  assert.equal(answer.view.kind, "folder");
  assert.deepEqual(answer.view.entries.map((entry) => entry.path), ["clients/acme.md"]);
  assert.deepEqual(answer.view.entries[0], { path: "clients/acme.md", name: "acme.md", kind: "file" });
  // The held-back note and the private subfolder's note are refused by name too.
  assert.equal((await object.view({ path: "clients/held.md" })).view, null);
  assert.equal((await object.view({ path: "clients/private/secret.md" })).view, null);
});

test("a revoked grant is refused at once", { skip }, async () => {
  const object = objectWith();
  assert.equal((await object.view({ path: "plans/q1.md" })).view.path, "plans/q1.md");
  object.store.access.put(RECORDS(6, { revokeQ1: true }));
  object.store.rows.putRules(object.store.access.render("guest"), "guest");
  assert.equal((await object.view({ path: "plans/q1.md" })).view, null);
});

test("held guest rules narrower than the grant rows still refuse: both must agree", { skip }, async () => {
  const object = objectWith();
  const held = object.store.access.render("guest");
  object.store.rows.putRules({ ...held, accessVersion: held.accessVersion + 1, notes: [...held.notes.filter((note) => note.path !== "plans/q1.md"), { path: "plans/q1.md", visibility: "private" }] }, "guest");
  assert.equal((await object.view({ path: "plans/q1.md" })).view, null);
  // And grant rows narrower than the held rules refuse too: held rules that open the private subfolder to the folder's
  // grant, while the grant rows keep it private, do not let the reader in, though they hold that grant's name.
  const wide = objectWith();
  const rendered = wide.store.access.render("guest");
  wide.store.rows.putRules(
    { ...rendered, accessVersion: rendered.accessVersion + 1, folders: rendered.folders.map((folder) => (folder.prefix === "clients/private" ? { ...folder, visibility: `@#${ID(1)}` } : folder)) },
    "guest",
  );
  assert.equal((await wide.view({ path: "clients/private/secret.md" })).view, null);
  assert.equal((await wide.view({ path: "clients/acme.md" })).view.path, "clients/acme.md");
});

test("a member, a stranger, a missing path and a held-back note all answer the same refusal", { skip }, async () => {
  const object = objectWith();
  const refusals = [
    await grantViewAnswer(object.store, { userId: MEMBER, emails: [], path: "plans/q1.md" }),
    await grantViewAnswer(object.store, { userId: STRANGER, emails: [], path: "plans/q1.md" }),
    await object.view({ path: "plans/nothing-here.md" }),
    await object.view({ path: "clients/held.md" }),
    await object.view({ path: "team/notes.md" }),
  ];
  for (const refusal of refusals) assert.deepEqual(refusal, { served: true, view: null });
});

test("a member who also holds a grant reads as a member, never through it", { skip }, async () => {
  const set = RECORDS();
  set.rows = set.rows.map((row) => (row.token === ID(6) ? { ...row, grantees: [...row.grantees, { kind: "user", id: MEMBER, role: "edit" }] } : row));
  const object = objectWith({ set });
  assert.deepEqual(await grantViewAnswer(object.store, { userId: MEMBER, emails: [], path: "plans/q1.md" }), { served: true, view: null });
});

test("a note id two live rows hold names neither", { skip }, async () => {
  const object = objectWith();
  object.store.rows.put([{ id: "n6b", noteId: ID(6), path: "plans/q1-copy.md", kind: "file", at: 20 }]);
  assert.deepEqual(await object.view({ noteId: ID(6) }), { served: true, view: null });
});

test("nothing is served before both homes are the object, or with no access set or guest rules", { skip }, async () => {
  assert.deepEqual(await objectWith({ home: "bucket" }).view({ path: "plans/q1.md" }), { served: false });
  assert.deepEqual(await objectWith({ accessHome: "convex" }).view({ path: "plans/q1.md" }), { served: false });
  assert.deepEqual(await objectWith({ set: null }).view({ path: "plans/q1.md" }), { served: false });
  assert.deepEqual(await objectWith({ rules: false }).view({ path: "plans/q1.md" }), { served: false });
});

test("ws.grants.view answers through the object's door, refuses a bad locator, and refuses another workspace", { skip }, async () => {
  const object = objectWith();
  const answer = await object.call("ws.grants.view", { userId: OUTSIDER, emails: [], path: "plans/q1.md" });
  assert.equal(answer.status, 200);
  assert.equal(answer.body.view.path, "plans/q1.md");
  // Both locators, or neither: refused.
  assert.notEqual((await object.call("ws.grants.view", { userId: OUTSIDER, emails: [], path: "plans/q1.md", noteId: ID(6) })).status, 200);
  assert.notEqual((await object.call("ws.grants.view", { userId: OUTSIDER, emails: [] })).status, 200);
  // No reader, or no address list: refused.
  assert.notEqual((await object.call("ws.grants.view", { emails: [], path: "plans/q1.md" })).status, 200);
  assert.notEqual((await object.call("ws.grants.view", { userId: OUTSIDER, path: "plans/q1.md" })).status, 200);
  // The object is pinned to w1: a call naming w2 is refused before anything is judged.
  const other = await object.call("ws.grants.view", { userId: OUTSIDER, emails: [], path: "plans/q1.md" }, "w2");
  assert.notEqual(other.status, 200);
  assert.equal(other.body.view, undefined);
});

// The block rule (SUPA-93 step 2, `outsider.ts` `blockedGrantNames`): grants a blocked person wrote stop giving the
// reader anything, unless someone they did not block also named them on the row, and a grant with no writer is kept.
// Sabotage, each confirmed to fail here: not filtering the names by `blockedGrantNames` (the blocked test fails),
// dropping a row when any one of its grants is blocked rather than all (the co-granted test fails), and serving a set
// without `granters` to a reader with blocks (the not-served test fails).
const BLOCKED = "uBlocked1";
const FRIEND = "uFriend1";

/** The grant rows with writers: q1 by the blocked account, edit.md by the blocked account and a friend, mailed.md with no writer. */
const WRITTEN = (granters = true) => {
  const set = RECORDS();
  const by = { [ID(1)]: BLOCKED, [ID(6)]: BLOCKED, [ID(8)]: undefined };
  set.rows = set.rows.map((row) => {
    if (row.token === ID(7)) {
      return { ...row, grantees: [{ kind: "user", id: OUTSIDER, role: "edit", grantedBy: BLOCKED }, { kind: "email", id: "outsider@example.test", role: "view", grantedBy: FRIEND }] };
    }
    if (!(row.token in by)) return row;
    return { ...row, grantees: row.grantees.map((grantee) => (by[row.token] ? { ...grantee, grantedBy: by[row.token] } : grantee)) };
  });
  return { ...set, granters };
};

test("a grant a blocked person wrote opens nothing to the reader who blocked them", { skip }, async () => {
  const object = objectWith({ set: WRITTEN() });
  assert.equal((await object.view({ path: "plans/q1.md" })).view.path, "plans/q1.md", "with nobody blocked, the grant opens");
  assert.deepEqual(await object.view({ path: "plans/q1.md", blocked: [BLOCKED] }), { served: true, view: null });
  // A folder grant the blocked person wrote takes its children with it.
  assert.deepEqual(await object.view({ path: "clients", list: true, blocked: [BLOCKED] }), { served: true, view: null });
  assert.deepEqual(await object.view({ path: "clients/acme.md", blocked: [BLOCKED] }), { served: true, view: null });
  // Blocking somebody else changes nothing.
  assert.equal((await object.view({ path: "plans/q1.md", blocked: [STRANGER] })).view.path, "plans/q1.md");
});

test("a row someone unblocked also named the reader on stays open, with every name it gives", { skip }, async () => {
  const object = objectWith({ set: WRITTEN() });
  const answer = await object.view({ path: "plans/edit.md", emails: ["outsider@example.test"], blocked: [BLOCKED] });
  assert.equal(answer.view.path, "plans/edit.md");
  // As in Convex: the row is kept whole, the blocked person's edit grant with it.
  assert.equal(answer.view.mayEdit, true);
  // Without the friend's address grant, the blocked person's edit grant alone opens nothing.
  assert.deepEqual(await object.view({ path: "plans/edit.md", emails: [], blocked: [BLOCKED] }), { served: true, view: null });
});

test("a grant that records no writer is kept for a reader with blocks", { skip }, async () => {
  const object = objectWith({ set: WRITTEN() });
  assert.equal((await object.view({ path: "plans/mailed.md", emails: ["outsider@example.test"], blocked: [BLOCKED] })).view.path, "plans/mailed.md");
});

test("a set that does not carry its writers is not served to a reader with blocks, and is to one without", { skip }, async () => {
  const object = objectWith({ set: WRITTEN(false) });
  assert.deepEqual(await object.view({ path: "plans/mailed.md", emails: ["outsider@example.test"], blocked: [BLOCKED] }), { served: false });
  assert.equal((await object.view({ path: "plans/q1.md", blocked: [] })).view.path, "plans/q1.md");
});

test("a blocked list that is not account ids is refused", { skip }, async () => {
  const object = objectWith({ set: WRITTEN() });
  await assert.rejects(object.view({ path: "plans/q1.md", blocked: "uBlocked1" }));
  await assert.rejects(object.view({ path: "plans/q1.md", blocked: ["not an id!"] }));
  await assert.rejects(object.view({ path: "plans/q1.md", blocked: Array.from({ length: 501 }, (_, n) => `u${n}`) }));
});
