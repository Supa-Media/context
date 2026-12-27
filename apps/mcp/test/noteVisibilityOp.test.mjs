// `ws.write.noteVisibility` (src/workspaceStore/noteVisibility.js, dispatched by serveWrites.js): a note's own
// visibility decided and committed in the workspace object, as Convex's `setNoteVisibilityHandler` decides it. Proves:
// private on a team folder keeps the row's base and records the exception; team on a team folder with nothing held
// inherits; members keeps a members grant; a user grant is kept; an editor or member is refused; the cases the object
// leaves to Convex (accounts, a pinned workspace, the chat homes, no row, a folder, a no-op, no set, no actor id) answer
// DEFER and write nothing; the mirror record carries the audit block the Convex action wrote.
//
// Sabotage, confirmed to fail here: `inherited` computed from the note instead of its folder, and `listForTier` keeping
// a built-in grant it should drop.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { durableSqlite } from "./durableSqlite.mjs";

// Fake identifiers only.
const WS = "ws_one";
const FOLDER = "0190aaaa-0000-7000-8000-0000000000f0";
const PLAN = "0190aaaa-0000-7000-8000-00000000000a";
const OWNER = { role: "owner", userId: "user-owner", clientId: "context_console" };
const EDITOR = { role: "editor", userId: "user-editor", clientId: "context_console" };
const MEMBER = { role: "member", userId: "user-member", clientId: "context_console" };
const U = { kind: "user", id: "user-u1", role: "view" };
const MEMBERS = { kind: "members", id: "members", role: "view" };

const byKey = (key) => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);

/** A workspace object's store as `ready()` builds it, over real SQLite, with its tree rows seeded. */
function objectStore({ flushDone = true } = {}) {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  const access = workspaceAccess(sql);
  const mirror = mirrorOutbox(sql);
  const counts = { flushes: 0, soon: 0 };
  const flush = { done: flushDone };
  const store = {
    sql,
    rows,
    access,
    mirror,
    transact,
    objects: texObjects(sql),
    flushMirror: async () => {
      counts.flushes += 1;
      return { done: flush.done };
    },
    mirrorSoon: () => {
      counts.soon += 1;
    },
  };
  rows.put([
    { id: FOLDER, path: "projects", kind: "folder", at: 1 },
    { id: "row-plan", noteId: PLAN, path: "projects/plan.md", kind: "file", at: 1 },
    { id: "row-tex", path: "tex", kind: "folder", at: 1 },
    { id: "row-chat", path: "tex/groups/x/a.md", kind: "file", at: 1 },
  ]);
  return { store, mirror, counts, flush };
}

/** An access set as the control plane pushes it (`{token, kind, path, base, grantees}` rows). */
function setOf(version, rows, extra = {}) {
  return { version, rows, pending: [], accounts: false, sealsChats: false, moving: 0, ...extra };
}

const FOLDER_TEAM = { token: FOLDER, kind: "folder", path: "projects", base: "team", grantees: [] };

/** A set row as `renderAccess` takes it (`AccessRow`). */
function toAccessRow(row) {
  return {
    path: row.path,
    noteId: row.token,
    kind: row.kind,
    grantees: row.grantees,
    ...(row.base ? { base: row.base } : {}),
    ...(row.sealed ? { sealed: true } : {}),
  };
}

/** The rules one audience is judged by, rendered by `renderAccess` (the gateway's port) from the rows as sent. */
function rendered(rows, audience, accessVersion) {
  const { rules, overrides } = renderAccess(withChatSeal(rows.map(toAccessRow)), audience);
  return {
    accessVersion,
    folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })).sort(byKey("prefix")),
    notes: [...overrides].map(([path, visibility]) => ({ path, visibility })).sort(byKey("path")),
  };
}

/** The rules a push carries for a set. */
function rulesOf(set) {
  const judged = set.sealsChats ? [...set.rows, { path: "tex/groups", token: "sealed-chats", kind: "folder", grantees: [], sealed: true }] : set.rows;
  return { member: rendered(judged, "member", set.version), guest: rendered(judged, "guest", set.version) };
}

/** A Convex push: `ws.apply` with rules and the access set, through the object's dispatch. */
async function push(store, set, rules = rulesOf(set)) {
  const request = new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
    body: JSON.stringify({ workspaceId: WS, rows: [], removed: [], at: 1, rules, access: set }),
  });
  const response = await serveWorkspaceStore(store, request);
  assert.equal(response.status, 200);
  return response.json();
}

/** An object that has taken the access set at version 5 (projects/ open to the team) with its parity equal. */
async function ready({ flushDone = true, set = {} } = {}) {
  const object = objectStore({ flushDone });
  const sent = setOf(5, [FOLDER_TEAM], set);
  const pushed = await push(object.store, sent);
  assert.equal(pushed.access.kept, true);
  return { ...object, pushed };
}

/** `ws.write.noteVisibility` as `serve.js` dispatches it: the body's status and JSON. */
async function write(store, fields, now = 4) {
  const response = await serveWrites(store, "ws.write.noteVisibility", { workspaceId: WS, ...fields }, now);
  return { status: response.status, body: await response.json() };
}

/** A user grant on the note, set the way the owner sets it: `ws.write.access` (the list is its op, not this one). */
async function grant(store, fields, now = 4) {
  const response = await serveWrites(store, "ws.write.access", { workspaceId: WS, ...fields }, now);
  return { status: response.status, body: await response.json() };
}

const PLAN_PATH = "projects/plan.md";

test("private on a team folder: the note's base is private, the exception is recorded, the audit rides the mirror record", async () => {
  const { store, mirror, counts } = await ready();
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "private", actor: OWNER }), {
    status: 200,
    body: { ok: true, version: 6, path: PLAN_PATH, visibility: "private", inherited: "team", exception: true },
  });
  assert.deepEqual(store.rows.rules("member").notes, [{ path: PLAN_PATH, visibility: "private" }]);
  const queued = mirror.pending();
  assert.equal(queued.length, 1);
  assert.equal(queued[0].change.op, "access");
  assert.equal(queued[0].change.record.base, "private");
  assert.equal(queued[0].change.record.narrowing, true);
  assert.deepEqual(queued[0].change.record.audit, { actorUserId: "user-owner", to: "private", visibility: "private", exception: true });
  assert.equal(counts.flushes, 0);
});

test("team on a team folder with nothing held is already so: DEFER, nothing written", async () => {
  const { store, mirror } = await ready();
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "team", actor: OWNER }), { status: 200, body: { ok: false, code: "DEFER" } });
  assert.equal(mirror.count(), 0);
  assert.equal(store.access.version(), 5);
});

test("private then team on the team folder: the base goes back to inherit, no exception, and the audit says team", async () => {
  const { store, mirror } = await ready();
  await write(store, { path: PLAN_PATH, visibility: "private", actor: OWNER });
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "team", actor: OWNER }, 7), {
    status: 200,
    body: { ok: true, version: 7, path: PLAN_PATH, visibility: "team", inherited: "team", exception: false },
  });
  const queued = mirror.pending();
  assert.equal(queued[1].change.record.base, null, "inherit is a null base on the row");
  assert.equal(queued[1].change.record.audit.exception, false);
  assert.equal(queued[1].change.record.audit.visibility, "team");
  assert.equal(queued[1].change.record.audit.to, "team");
});

test("members: the note is private with a members grant at view, and taking members off again removes it", async () => {
  const { store } = await ready();
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "private", members: true, actor: OWNER }), {
    status: 200,
    body: { ok: true, version: 6, path: PLAN_PATH, visibility: "private", inherited: "team", exception: true },
  });
  assert.deepEqual(store.access.set().rows.find((row) => row.token === PLAN).grantees, [MEMBERS]);
  assert.equal(store.access.set().rows.find((row) => row.token === PLAN).base, "private");

  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "private", actor: OWNER }, 8), {
    status: 200,
    body: { ok: true, version: 8, path: PLAN_PATH, visibility: "private", inherited: "team", exception: true },
  });
  assert.deepEqual(store.access.set().rows.find((row) => row.token === PLAN).grantees, []);
});

test("a note with a user grant keeps the grant and keeps its base when set to the folder's tier", async () => {
  const { store, mirror } = await ready();
  assert.deepEqual(await grant(store, { path: PLAN_PATH, grantees: [U], actor: OWNER }), { status: 200, body: { ok: true, version: 6 } });
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "team", actor: OWNER }, 7), {
    status: 200,
    body: { ok: true, version: 7, path: PLAN_PATH, visibility: "team", inherited: "team", exception: false },
  });
  const held = store.access.set().rows.find((row) => row.token === PLAN);
  assert.equal(held.base, "team", "a listed note keeps its own base, not inherit");
  assert.deepEqual(held.grantees, [{ ...U, grantedBy: OWNER.userId, grantedAt: 4 }], "the grant keeps who wrote it, and when, through the visibility change");
  assert.equal(mirror.pending()[1].change.record.base, "team");
});

test("an editor or a member is refused: FORBIDDEN, nothing written", async () => {
  const { store, mirror } = await ready();
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "private", actor: EDITOR }), { status: 200, body: { ok: false, code: "FORBIDDEN" } });
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "private", actor: MEMBER }), { status: 200, body: { ok: false, code: "FORBIDDEN" } });
  assert.equal(mirror.count(), 0);
  assert.equal(store.access.version(), 5);
});

test("accounts is the control plane's: DEFER, nothing written", async () => {
  const { store, mirror } = await ready();
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "team", accounts: true, actor: OWNER }), { status: 200, body: { ok: false, code: "DEFER" } });
  assert.equal(mirror.count(), 0);
});

test("a pinned workspace (accounts in the set): team and members are DEFER, private alone is taken", async () => {
  const { store, mirror } = await ready({ set: { accounts: true } });
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "private", members: true, actor: OWNER }), { status: 200, body: { ok: false, code: "DEFER" } });
  await write(store, { path: PLAN_PATH, visibility: "private", actor: OWNER });
  assert.equal(mirror.count(), 1, "private is taken in a pinned workspace; the team change below is not");
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "team", actor: OWNER }), { status: 200, body: { ok: false, code: "DEFER" } });
});

test("a path with no live row, a folder, and a chat home are DEFER and write nothing", async () => {
  const { store, mirror } = await ready();
  for (const path of ["projects/missing.md", "projects", "tex/groups/x/a.md"]) {
    assert.deepEqual(await write(store, { path, visibility: "private", actor: OWNER }), { status: 200, body: { ok: false, code: "DEFER" } }, path);
  }
  assert.equal(mirror.count(), 0);
});

test("a change that is already so is DEFER: Convex makes its own no-op change and its lines", async () => {
  const { store, mirror } = await ready();
  await write(store, { path: PLAN_PATH, visibility: "private", actor: OWNER });
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "private", actor: OWNER }, 7), { status: 200, body: { ok: false, code: "DEFER" } });
  assert.equal(mirror.count(), 1);
});

test("no access set held, or an owner with no user id, is DEFER", async () => {
  const bare = objectStore();
  assert.deepEqual(await write(bare.store, { path: PLAN_PATH, visibility: "private", actor: OWNER }), { status: 200, body: { ok: false, code: "DEFER" } });
  assert.equal(bare.mirror.count(), 0);

  const { store, mirror } = await ready();
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "private", actor: { role: "owner" } }), { status: 200, body: { ok: false, code: "DEFER" } });
  assert.equal(mirror.count(), 0);
});

test("a body that is not a visibility change is refused by the op (422), never written", async () => {
  const { store, mirror } = await ready();
  for (const fields of [
    { path: PLAN_PATH, visibility: "public", actor: OWNER },
    { path: PLAN_PATH, visibility: "private", members: "yes", actor: OWNER },
    { path: PLAN_PATH, visibility: "team", members: true, actor: OWNER },
    { path: PLAN_PATH, visibility: "private", members: true, accounts: true, actor: OWNER },
    { path: PLAN_PATH, visibility: "private", actor: { role: "bogus" } },
    { path: "", visibility: "private", actor: OWNER },
  ]) {
    assert.equal((await write(store, fields)).status, 422, JSON.stringify(fields));
  }
  assert.equal(mirror.count(), 0);
});
