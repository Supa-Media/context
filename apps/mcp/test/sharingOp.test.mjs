// `ws.write.sharing` (src/workspaceStore/sharingWrite.js, dispatched by serveWrites.js): who can see a note or a folder,
// decided and committed in the workspace object, which holds the only live copy. Proves: a tier's base and exception on
// a note and on a folder; members and accounts, and both in the pinned workspace; a named person is kept by a tier; a
// list replaces the list, names each person one way, and asks for a name it can't place before it writes anything; an
// editor or member is refused; the mirror record carries what the audit trail and activity need.
//
// Sabotage, each to fail here: `inherited` computed from the note instead of its folder; `listForTier` keeping a
// built-in grant it should drop; an unheld `userId` or `groupId` taken as sent; `expectedRow` not passed on; the owner
// check dropped; `accounts` taken outside the pinned workspace.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";
import { accessRowFingerprint } from "../../../packages/shared/src/accessRowFingerprint.cjs";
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
const ACCOUNTS = { kind: "accounts", id: "accounts", role: "view" };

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

/** `ws.write.sharing` as `serve.js` dispatches it: the body's status and JSON. */
async function write(store, fields, now = 4) {
  const response = await serveWrites(store, "ws.write.sharing", { workspaceId: WS, kind: "file", workspaceKind: "shared", ...fields }, now);
  const body = await response.json();
  // Addresses alone are asked for: nobody's here, unless a test says whose they are.
  if (body.code === "RESOLVE" && body.handles.length === 0 && body.users.every((id) => id.includes("@"))) {
    return await write(store, { ...fields, resolved: [...(fields.resolved ?? []), ...body.users.map((handle) => ({ handle, grantee: null }))] }, now);
  }
  return { status: response.status, body };
}

/** A user grant on the note, set by an AI client's op: `ws.write.access`. */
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
  assert.deepEqual(queued[0].change.record.audit, { actorUserId: "user-owner", action: "visibility.note", to: "private", visibility: "private", exception: true });
  assert.equal(counts.flushes, 0);
});

test("team on a team folder with nothing held is already so: ok, nothing written", async () => {
  const { store, mirror } = await ready();
  assert.deepEqual(await write(store, { path: PLAN_PATH, visibility: "team", actor: OWNER }), {
    status: 200,
    body: { ok: true, version: 5, path: PLAN_PATH, visibility: "team", inherited: "team", exception: false },
  });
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

test("the pinned workspace: accounts is team plus every account, members is plain team, private takes both away", async () => {
  const { store } = await ready({ set: { accounts: true } });
  const row = () => store.access.set().rows.find((each) => each.token === PLAN);
  assert.equal((await write(store, { path: PLAN_PATH, visibility: "team", accounts: true, actor: OWNER })).body.visibility, "team");
  assert.deepEqual([row().base, row().grantees], ["team", [ACCOUNTS]]);
  assert.equal((await write(store, { path: PLAN_PATH, visibility: "private", members: true, actor: OWNER }, 8)).body.visibility, "team");
  assert.deepEqual(row()?.grantees ?? [], []);
  assert.equal((await write(store, { path: PLAN_PATH, visibility: "private", actor: OWNER }, 9)).body.visibility, "private");
  assert.deepEqual([row().base, row().grantees], ["private", []]);
});

test("every account is refused outside the pinned workspace, as a tier and on a list", async () => {
  const { store, mirror } = await ready();
  assert.deepEqual((await write(store, { path: PLAN_PATH, visibility: "team", accounts: true, actor: OWNER })).body, { ok: false, code: "FORBIDDEN" });
  assert.deepEqual((await write(store, { path: PLAN_PATH, base: "team", grantees: [{ accounts: true, role: "view" }], actor: OWNER })).body, { ok: false, code: "GRANTEE_NOT_FOUND" });
  assert.equal(mirror.count(), 0);
});

test("a folder made after the control plane's copy froze is opened and closed, with its own audit action", async () => {
  const { store, mirror } = await ready();
  store.rows.put([{ id: "row-new", path: "fresh", kind: "folder", at: 2 }]);
  const answer = (visibility, version) => ({ status: 200, body: { ok: true, version, path: "fresh", visibility, inherited: visibility, exception: false } });
  assert.deepEqual(await write(store, { path: "fresh", kind: "folder", visibility: "team", actor: OWNER }, 6), answer("team", 6));
  assert.deepEqual(store.rows.rules("member").folders.find((rule) => rule.prefix === "fresh"), { prefix: "fresh", visibility: "team" });
  assert.deepEqual(await write(store, { path: "fresh", kind: "folder", visibility: "private", actor: OWNER }, 7), answer("private", 7));
  assert.deepEqual(mirror.pending().map((each) => each.change.record.audit), ["team", "private"].map((to) => ({ actorUserId: "user-owner", action: "visibility.folder", to, visibility: to })));
});

test("a path with no row, or a row of the other kind, is NOT_FOUND; a chat home is FORBIDDEN; nothing is written", async () => {
  const { store, mirror } = await ready();
  for (const [path, kind, code] of [["projects/missing.md", "file", "NOT_FOUND"], ["projects", "file", "NOT_FOUND"], [PLAN_PATH, "folder", "NOT_FOUND"], ["tex/groups/x/a.md", "file", "FORBIDDEN"], ["tex/groups/no-such", "folder", "FORBIDDEN"]]) {
    assert.deepEqual((await write(store, { path, kind, visibility: "private", actor: OWNER })).body, { ok: false, code }, path);
    assert.deepEqual((await write(store, { path, kind, grantees: [], actor: OWNER })).body, { ok: false, code }, path);
  }
  assert.equal(mirror.count(), 0);
});

test("the tex folder is closed like any other where it holds no chat homes, and stays FORBIDDEN where it does", async () => {
  for (const homes of [false, true]) {
    const { store } = await ready();
    store.rows.put([{ id: "row-tex", path: "tex", kind: "folder", at: 2 }, ...(homes ? [{ id: "row-homes", path: "tex/groups", kind: "folder", at: 2 }] : [])]);
    const { body } = await write(store, { path: "tex", kind: "folder", base: "private", grantees: [], actor: OWNER });
    assert.equal(body.ok === true ? "closed" : body.code, homes ? "FORBIDDEN" : "closed");
  }
});

test("a list replaces the row's, keeps its base, and says who came and went", async () => {
  const { store, mirror } = await ready();
  const list = (grantees, fields = {}, now = 6) => write(store, { path: PLAN_PATH, grantees, actor: OWNER, ...fields }, now);
  assert.deepEqual((await list([{ email: " Ada@Example.com ", role: "edit" }, { members: true, role: "view" }], { base: "private" })).body, { ok: true, version: 6, path: PLAN_PATH });
  assert.deepEqual((await list([{ email: "ada@example.com", role: "view" }], {}, 7)).body.ok, true);
  const row = store.access.set().rows.find((each) => each.token === PLAN);
  assert.equal(row.base, "private");
  assert.deepEqual(row.grantees.map(({ kind, id, role }) => [kind, id, role]), [["email", "ada@example.com", "view"]]);
  const { record } = mirror.pending()[1].change;
  assert.deepEqual(record.audit, { actorUserId: "user-owner", action: "access.list" });
  assert.deepEqual([record.added.map((each) => each.id), record.removed.map((each) => each.id)], [["ada@example.com"], ["members"]]);
  // Back to the folder's setting takes the list with it.
  assert.equal((await list([], { base: "inherit" }, 8)).body.ok, true);
  assert.deepEqual(store.access.set().rows.find((each) => each.token === PLAN)?.grantees ?? [], []);
});

test("a name the object can't place is asked for with nothing written, then taken as told, or refuses the whole list", async () => {
  const { store, mirror } = await ready();
  const grantees = [{ handle: "@Ada", role: "view" }, { userId: "user-ben", role: "edit" }, { email: "cy@example.com", role: "view" }];
  const send = (resolved, now = 6) => write(store, { path: PLAN_PATH, grantees, ...(resolved ? { resolved } : {}), actor: OWNER }, now).then(({ body }) => body);
  const ada = { handle: "@ada", grantee: { kind: "user", id: "user-ada" } };
  assert.deepEqual(await send(), { ok: false, code: "RESOLVE", handles: ["@ada"], users: ["user-ben", "cy@example.com"] });
  assert.deepEqual(await send([ada]), { ok: false, code: "RESOLVE", handles: [], users: ["user-ben", "cy@example.com"] });
  assert.deepEqual(await send([ada, { handle: "user-ben", grantee: null }]), { ok: false, code: "GRANTEE_NOT_FOUND" });
  assert.deepEqual(await send([{ handle: "@ada", grantee: null }, { handle: "user-ben", grantee: { kind: "user", id: "user-ben" } }]), { ok: false, code: "GRANTEE_NOT_FOUND" });
  assert.equal(mirror.count(), 0);
  assert.equal((await send([ada, { handle: "user-ben", grantee: { kind: "user", id: "user-ben" } }])).ok, true);
  assert.deepEqual(store.access.set().rows.find((each) => each.token === PLAN).grantees.map((each) => each.id).sort(), ["cy@example.com", "user-ada", "user-ben"]);
  // Somebody named here already is taken by id without asking again.
  assert.equal((await write(store, { path: "projects", kind: "folder", grantees: [{ userId: "user-ben", role: "view" }], actor: OWNER }, 7)).body.ok, true);
});

test("a group by id is taken only where a list here names it", async () => {
  const { store } = await ready();
  const byId = () => write(store, { path: PLAN_PATH, grantees: [{ groupId: "group-1", role: "view" }], actor: OWNER }, 7).then(({ body }) => body);
  assert.deepEqual(await byId(), { ok: false, code: "GRANTEE_NOT_FOUND" });
  const resolved = [{ handle: "@crew", grantee: { kind: "group", id: "group-1" } }];
  assert.equal((await write(store, { path: "projects", kind: "folder", grantees: [{ handle: "@crew", role: "view" }], resolved, actor: OWNER }, 6)).body.ok, true);
  assert.equal((await byId()).ok, true);
});

test("a list written over a row somebody changed since is CONFLICT; one the row can't hold is INVALID", async () => {
  const { store, mirror } = await ready();
  const grantees = [{ email: "ada@example.com", role: "view" }];
  const send = (fields) => write(store, { path: PLAN_PATH, grantees, actor: OWNER, ...fields }, 6).then(({ body }) => body);
  assert.equal((await send({ expectedRow: accessRowFingerprint("private", []) })).code, "CONFLICT");
  for (const fields of [
    { base: "inherit" },
    { grantees: Array.from({ length: 101 }, (_, i) => ({ email: `p${i}@example.com`, role: "view" })) },
    { grantees: [{ email: "ada@example.com", handle: "@ada", role: "view" }] },
    { grantees: [{ role: "view" }] },
    { grantees: [{ email: "ada@example.com", role: "own" }] },
    { grantees: [{ members: false, role: "view" }] },
  ]) assert.deepEqual(await send(fields), { ok: false, code: "INVALID" }, JSON.stringify(fields).slice(0, 80));
  assert.deepEqual(await send({ grantees: [{ email: "not an address", role: "view" }] }), { ok: false, code: "GRANTEE_NOT_FOUND" });
  assert.equal(mirror.count(), 0);
  assert.equal((await send({ expectedRow: accessRowFingerprint(null, []) })).ok, true);
});

test("a personal workspace's Tex folder takes no team tier and no editor", async () => {
  const { store } = await ready();
  store.rows.put([{ id: "row-tex", path: "tex", kind: "folder", role: "tex", at: 2 }, { id: "row-list", path: "tex/list.md", kind: "file", at: 1 }]);
  const send = (fields) => write(store, { path: "tex/list.md", workspaceKind: "personal", actor: OWNER, ...fields }).then(({ body }) => body.code ?? "ok");
  assert.equal(await send({ visibility: "team" }), "FORBIDDEN");
  assert.equal(await send({ grantees: [{ email: "ada@example.com", role: "edit" }] }), "FORBIDDEN");
  assert.equal(await send({ grantees: [{ email: "ada@example.com", role: "view" }] }), "ok");
});

test("an object holding no access set is NOT_READY", async () => {
  const bare = objectStore();
  assert.deepEqual((await write(bare.store, { path: PLAN_PATH, visibility: "private", actor: OWNER })).body, { ok: false, code: "NOT_READY" });
  assert.equal(bare.mirror.count(), 0);
});

test("a body that is not a sharing change is refused by the op (422), never written", async () => {
  const { store, mirror } = await ready();
  for (const fields of [
    { path: PLAN_PATH, visibility: "public", actor: OWNER },
    { path: PLAN_PATH, visibility: "private", members: "yes", actor: OWNER },
    { path: PLAN_PATH, visibility: "team", members: true, actor: OWNER },
    { path: PLAN_PATH, visibility: "private", members: true, accounts: true, actor: OWNER },
    { path: PLAN_PATH, visibility: "private", kind: "row", actor: OWNER },
    { path: PLAN_PATH, visibility: "private", actor: { role: "bogus" } },
    { path: PLAN_PATH, visibility: "private", actor: { role: "owner" } },
    { path: PLAN_PATH, visibility: "private", grantees: [], actor: OWNER },
    { path: PLAN_PATH, grantees: "ada", actor: OWNER },
    { path: PLAN_PATH, grantees: [], base: "public", actor: OWNER },
    { path: "", visibility: "private", actor: OWNER },
  ]) {
    assert.equal((await write(store, fields)).status, 422, JSON.stringify(fields));
  }
  assert.equal(mirror.count(), 0);
});
