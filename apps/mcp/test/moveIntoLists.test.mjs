// `ws.write.move` into folders shared by a list (src/workspaceStore/accessMove.js, src/privacy/landing.js): the row an
// owner or an editor moves takes its new folder's list; in the team's folder an owner's takes base `private`, and an
// editor's is refused, since they would lose it. A viewer's
// answers are here too, from the object and from `POST /files/move`. The same table is held to the control plane's move in apps/convex/__tests__/sharedFoldersMove.test.ts. Every value is fake.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { accessNamesFor, renderAccess } from "../src/privacy/rowAccess.js";
import { opensToSomebodyNew } from "../src/privacy/landing.js";
import { handleFileOp } from "../src/live/fileOpsRoute.js";
import { SCOPE_READ, SCOPE_WRITE } from "../src/session.js";
import { openingAsk } from "../src/privacy/openingAsk.js";
import { toolMoveKeyedFolder } from "../src/tools/moves/keyedFolder.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { durableSqlite } from "./durableSqlite.mjs";

const WS = "ws_one";
const id = (n) => `0190aaaa-0000-7000-8000-${String(n).padStart(12, "0")}`;
const person = (name) => ({ kind: "user", id: name, role: "edit" });
const viewer = (name) => ({ kind: "user", id: name, role: "view" });
const guest = { kind: "email", id: "guest@example.invalid", role: "view" };

const FOLDERS = {
  open: { base: "team", grantees: [] },
  pair: { base: "private", grantees: [person("ann"), person("ben")] },
  solo: { base: "private", grantees: [person("ben")] },
  just: { base: "private", grantees: [person("ann")] },
  held: { base: "private", grantees: [] },
  outside: { base: "private", grantees: [guest] },
  // Cal may view both of these, and Ann may edit the second.
  viewed: { base: "private", grantees: [viewer("cal")] },
  "viewed-too": { base: "private", grantees: [viewer("cal"), person("ann")] },
  "viewed-less": { base: "private", grantees: [person("cal")] },
  "viewed/box": null,
  "held/box": null,
  "held/box/sub": null,
  "pair/box": null,
  "pair/mixed": null,
  "pair/hides": null,
};
const NOTES = {
  "open/plain.md": null,
  "pair/plain.md": null,
  "pair/for-ann.md": { base: "private", grantees: [person("ann")] },
  "solo/plain.md": null,
  "just/plain.md": null,
  "viewed/plain.md": null,
  "viewed/box/item.md": null,
  "viewed/for-cal.md": { base: "private", grantees: [viewer("cal")] },
  "held/plain.md": null,
  "held/box/item.md": null,
  "held/box/sub/deep.md": null,
  "held/box/for-ann.md": { base: "private", grantees: [person("ann")] },
  "pair/mixed/plain.md": null,
  "pair/mixed/for-ann.md": { base: "private", grantees: [person("ann")] },
  "pair/mixed/open.md": { base: "team", grantees: [] },
  "pair/hides/plain.md": null,
  "pair/hides/owners.md": { base: "private", grantees: [] },
  "open/named.md": { base: "team", grantees: [guest] },
};

/** `roles`: who is a member here and as what, for an object that decides that itself. */
async function ready(roles = null, more = {}) {
  const entries = [...Object.entries(FOLDERS), ...Object.entries(NOTES), ...Object.entries(more)].map(([path, access], n) => ({ path, access, token: id(n), kind: path.endsWith(".md") ? "file" : "folder" }));
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  rows.pinWorkspace(WS);
  rows.put(entries.map(({ path, token, kind }) => ({ id: `row-${token}`, noteId: token, path, kind, at: 1, ...(kind === "file" ? { storageKey: `notes/${token}.md`, etag: `e-${token}` } : {}) })));
  const store = { sql, rows, transact, access: workspaceAccess(sql), mirror: mirrorOutbox(sql), objects: texObjects(sql), flushMirror: async () => ({ done: true }), mirrorSoon: () => {} };
  if (roles !== null) {
    store.members = workspaceMembers(sql);
    store.members.setHome("object");
    store.members.put("members", Object.entries(roles).map(([userId, role]) => ({ userId, personalWorkspaceId: `p${userId}`, role, groups: [], at: 1 })));
  }
  const set = entries.filter(({ access }) => access !== null).map(({ path, token, kind, access }) => ({ token, kind, path, ...access }));
  const asRows = withChatSeal(set.map(({ token, ...row }) => ({ ...row, noteId: token })));
  const by = (key) => (a, b) => (a[key] < b[key] ? -1 : 1);
  const rendered = (audience) => {
    const { rules, overrides } = renderAccess(asRows, audience);
    return { accessVersion: 5, folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })).sort(by("prefix")), notes: [...overrides].map(([path, visibility]) => ({ path, visibility })).sort(by("path")) };
  };
  const call = async (op, body) => {
    const response = await serveWorkspaceStore(store, new Request("https://ws.test/call", { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: WS, ...body }) }));
    assert.equal(response.status, 200);
    return await response.json();
  };
  const pushed = await call("ws.apply", { rows: [], removed: [], at: 1, rules: { member: rendered("member"), guest: rendered("guest") }, access: { version: 5, rows: set, pending: [], accounts: false, sealsChats: false, moving: 0 } });
  assert.equal(pushed.access.kept, true);
  /** Who can open `path` now, by the object's own rules. */
  const openers = async (path) => {
    const now = store.access.set().rows.map(({ token, ...row }) => ({ ...row, noteId: token }));
    const sees = async (scope, caller, audience) => (await call("ws.rows.lookup", { paths: [path], scope, groups: accessNamesFor(caller, now), audience })).rows[0].found === true;
    const out = [];
    if (await sees("private", {}, "member")) out.push("owner");
    for (const name of ["ann", "ben", "cal"]) if (await sees("team", { userId: name }, "member")) out.push(name);
    if (await sees("team", { emails: [guest.id] }, "guest")) out.push("guest");
    return out;
  };
  const move = async (from, to, scope = "private", groups = [], more = {}) => await call("ws.write.move", { from, to, scope, groups, ...more });
  /** The same move by a member, who holds the names their lists give them. */
  const moveAs = async (name, from, to, op = "ws.write.move", scope = "team") => {
    const groups = [...accessNamesFor({ userId: name }, store.access.set().rows.map(({ token, ...row }) => ({ ...row, noteId: token })))];
    const caller = { scope, groups, userId: name };
    return await call(op, op === "ws.write.move" ? { from, to, ...caller } : { moves: from.map((source, n) => ({ from: source, to: to[n] })), ...caller });
  };
  const archiveAs = async (name, from, archive) => {
    if (name === null) return await call("ws.write.move", { from, archive, scope: "private", groups: [] });
    const groups = [...accessNamesFor({ userId: name }, store.access.set().rows.map(({ token, ...row }) => ({ ...row, noteId: token })))];
    return await call("ws.write.move", { from, archive, scope: "team", groups, userId: name });
  };
  /** The app's own route, for the same person, over this object. */
  const routeAs = async (name, from, to) => {
    const grantedGroups = new Set(accessNamesFor({ userId: name }, store.access.set().rows.map(({ token, ...row }) => ({ ...row, noteId: token }))));
    const client = { write: { move: async (body) => await call("ws.write.move", body) } };
    const response = await handleFileOp(
      new Request("https://gateway.example/files/move", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ from, to }) }),
      "/files/move",
      { objectReading: { client, home: "object", behind: false } },
      { scope: "team", grantedGroups, actorUserId: name, scopes: [SCOPE_READ, SCOPE_WRITE] },
    );
    return { status: response.status, body: await response.json() };
  };
  /** An AI client's real `move_folder` for an editor: who would be asked about it, and then the tool itself. */
  const folderToolAs = async (name, from, to) => {
    const names = new Set(accessNamesFor({ userId: name }, store.access.set().rows.map(({ token, ...row }) => ({ ...row, noteId: token }))));
    const asked = [];
    const { rules, overrides } = renderAccess(asRows, "member");
    await openingAsk("move_folder", { source: from, destination: to }, { privacy: async () => ({ rules, overrides }), scope: "team", whoOpens: async ({ items }) => (asked.push(...items), null) });
    const kept = new Map();
    const bucket = { capabilities: {}, get: async () => null, head: async () => null, put: async (key, value) => (kept.set(key, value), { etag: "e" }), delete: async () => {}, list: async () => ({ objects: [], truncated: false }) };
    const reading = { client: { write: { move: async (body) => await call("ws.write.move", body) } }, home: "object", behind: false, canWrite: true, scope: "team", names, userId: name, workspaceId: WS, log: () => {} };
    const answer = await toolMoveKeyedFolder({ ...bucket, keyedLayout: true, objectReading: reading }, "team", rules, overrides, from, to, false);
    return { asked, moved: answer.isError !== true };
  };
  const changes = () => store.mirror.pending(20).map((entry) => entry.change.op);
  return { openers, move, moveAs, folderToolAs, routeAs, archiveAs, changes };
}

for (const [from, to, openers, pinned] of [
  ["held/plain.md", "outside/a.md", ["owner", "guest"], false],
  ["just/plain.md", "outside/b.md", ["owner", "guest"], false],
  ["solo/plain.md", "pair/c.md", ["owner", "ann", "ben"], false],
  ["pair/plain.md", "open/d.md", ["owner"], true],
  ["pair/for-ann.md", "solo/e.md", ["owner", "ann"], false],
  ["pair/plain.md", "just/f.md", ["owner", "ann"], false],
  ["pair/plain.md", "pair/box/g.md", ["owner", "ann", "ben"], false],
  ["held/plain.md", "open/j.md", ["owner"], true],
  ["pair/plain.md", "held/h.md", ["owner"], false],
  ["open/plain.md", "outside/i.md", ["owner", "guest"], false],
]) {
  // Every move from the app and the tools asks for the whole folder, and a note's says the same.
  for (const more of [{}, { wholeFolder: true }]) test(`${from} to ${to}${more.wholeFolder ? ", asked for as the whole folder" : ""}`, async () => {
    const f = await ready();
    assert.equal((await f.move(from, to, "private", [], more)).ok, true);
    assert.deepEqual(await f.openers(to), openers);
    assert.deepEqual(f.changes(), pinned ? ["narrowBases", "tree"] : ["tree"]);
  });
}

for (const more of [{}, { wholeFolder: true }]) test(`a folder: every note and subfolder inside it, and a note's own list goes with it${more.wholeFolder ? ", asked for whole" : ""}`, async () => {
  const f = await ready();
  assert.equal((await f.move("held/box", "pair/moved", "private", [], more)).ok, true);
  assert.deepEqual(await f.openers("pair/moved/item.md"), ["owner", "ann", "ben"]);
  assert.deepEqual(await f.openers("pair/moved/sub/deep.md"), ["owner", "ann", "ben"]);
  assert.deepEqual(await f.openers("pair/moved/for-ann.md"), ["owner", "ann"]);
});

test("a list that cannot be read counts as somebody new", () => {
  assert.equal(opensToSomebodyNew("private", "@#gone", []), true);
  assert.equal(opensToSomebodyNew("@#gone", "@#here", [{ token: "here", grantees: [person("ann")] }]), true);
  assert.equal(opensToSomebodyNew("team", "@#gone", []), false);
});

for (const more of [{}, { wholeFolder: true }]) test(`a folder with mixed contents: what follows its folder opens to the new one's people, and what has its own access keeps it${more.wholeFolder ? ", asked for whole" : ""}`, async () => {
  const f = await ready();
  assert.equal((await f.move("pair/mixed", "outside/mixed", "private", [], more)).ok, true);
  assert.deepEqual(await f.openers("outside/mixed/plain.md"), ["owner", "guest"]);
  assert.deepEqual(await f.openers("outside/mixed/for-ann.md"), ["owner", "ann"]);
  assert.deepEqual(await f.openers("outside/mixed/open.md"), ["owner", "ann", "ben", "cal"]);
});

test("an editor's move that would take the note from its own mover is refused, and nothing changes", async () => {
  const f = await ready();
  for (const [who, from, to, before] of [
    ["ann", "pair/plain.md", "open/b.md", ["owner", "ann", "ben"]],
    ["ann", "just/plain.md", "open/c.md", ["owner", "ann"]],
    ["ann", "pair/box", "open/box", null],
  ]) {
    assert.deepEqual(await f.moveAs(who, from, to), { ok: false, code: "MOVE_NOT_ALLOWED" }, `${from} to ${to}`);
    if (before !== null) assert.deepEqual(await f.openers(from), before);
    assert.deepEqual(await f.openers(to), []);
  }
  assert.deepEqual(f.changes(), []);
});

test("an editor's move that opens to somebody new follows its new folder, by either way in", async () => {
  const f = await ready();
  assert.equal((await f.moveAs("ben", "solo/plain.md", "pair/a.md")).ok, true);
  assert.deepEqual(await f.openers("pair/a.md"), ["owner", "ann", "ben"]);
  assert.equal((await f.routeAs("ann", "just/plain.md", "pair/b.md")).status, 200);
  assert.deepEqual(await f.openers("pair/b.md"), ["owner", "ann", "ben"]);
  assert.deepEqual(f.changes(), ["tree", "tree"]);
});

test("a folder's viewer: what a move or an archive answers, by each way in", async () => {
  const f = await ready();
  const refused = { ok: false, code: "MOVE_VIEW_ONLY" };
  assert.deepEqual(await f.moveAs("cal", "viewed/plain.md", "viewed-too/a.md"), refused);
  assert.deepEqual(await f.moveAs("cal", "viewed/box", "viewed-too/box"), refused);
  assert.deepEqual(await f.archiveAs("cal", "viewed/plain.md", { root: "viewed-too", roots: ["viewed-too"] }), refused);
  assert.deepEqual(await f.routeAs("cal", "viewed/plain.md", "viewed-too/a.md"), { status: 403, body: { error: "move_view_only" } });
  const batch = await f.moveAs("cal", ["viewed/for-cal.md", "viewed/plain.md"], ["viewed-too/b.md", "viewed-too/c.md"], "ws.write.moveMany");
  assert.deepEqual([batch.ok, batch.code, batch.index], [false, "MOVE_VIEW_ONLY", 1]);
  assert.deepEqual(await f.openers("viewed/plain.md"), ["owner", "cal"]);
  assert.deepEqual(await f.openers("viewed/box/item.md"), ["owner", "cal"]);
  assert.deepEqual(await f.openers("viewed-too/a.md"), []);
  assert.deepEqual(f.changes(), []);
});

test("an AI client's folder move that the object makes for an editor was asked about first", async () => {
  const f = await ready();
  assert.deepEqual(await f.folderToolAs("ann", "pair/mixed", "viewed-too/mixed"), { asked: [{ from: "pair/mixed", to: "viewed-too/mixed" }], moved: true });
  assert.deepEqual(await f.openers("viewed-too/mixed/plain.md"), ["owner", "ann", "cal"]);
});

test("the mover's role is the one the workspace object holds", async () => {
  const f = await ready({ cal: "editor", ann: "editor", dee: "owner" });
  const refused = { ok: false, code: "MOVE_VIEW_ONLY" };
  assert.deepEqual(await f.moveAs("cal", "viewed/plain.md", "viewed-too/a.md", "ws.write.move", "private"), refused);
  assert.deepEqual(await f.moveAs("cal", "viewed/box", "viewed-too/box", "ws.write.move", "private"), refused);
  const batch = await f.moveAs("cal", ["viewed/plain.md"], ["viewed-too/b.md"], "ws.write.moveMany", "private");
  assert.deepEqual([batch.ok, batch.code], [false, "MOVE_VIEW_ONLY"]);
  assert.deepEqual(await f.moveAs("ann", "pair/plain.md", "open/b.md", "ws.write.move", "private"), { ok: false, code: "MOVE_NOT_ALLOWED" });
  assert.deepEqual(f.changes(), []);
  assert.equal((await f.moveAs("dee", "viewed/plain.md", "viewed-too/a.md", "ws.write.move", "private")).ok, true);
});

test("and still moves one within what they only view, or that has a list of its own", async () => {
  const f = await ready();
  assert.equal((await f.moveAs("cal", "viewed/plain.md", "viewed/box/a.md")).ok, true);
  // Nor where its viewer may edit: held to view there, a move is no way to edit it (`named to view can't change it`).
  assert.deepEqual(await f.moveAs("cal", "viewed/box/item.md", "viewed-less/b.md"), { ok: false, code: "MOVE_VIEW_ONLY" });
  assert.equal((await f.moveAs("cal", "viewed/for-cal.md", "viewed-too/c.md")).ok, true);
  assert.deepEqual(await f.openers("viewed-too/c.md"), ["owner", "cal"]);
});

test("an editor's move that opens to nobody new is made as before", async () => {
  const f = await ready();
  assert.equal((await f.moveAs("ann", "pair/plain.md", "just/a.md")).ok, true);
  assert.deepEqual(await f.openers("just/a.md"), ["owner", "ann"]);
  assert.equal((await f.moveAs("ann", "pair/for-ann.md", "open/b.md")).ok, true);
  assert.deepEqual(await f.openers("open/b.md"), ["owner", "ann"]);
  assert.equal((await f.moveAs("ann", "open/plain.md", "pair/c.md")).ok, true);
  assert.deepEqual(await f.openers("pair/c.md"), ["owner", "ann", "ben"]);
  assert.deepEqual(f.changes(), ["tree", "tree", "tree"]);
});

test("an editor's archive: refused where they would lose the note, and made as before where they would not", async () => {
  const f = await ready();
  const archive = { root: "open", roots: ["open"] };
  assert.deepEqual(await f.archiveAs("ann", "pair/plain.md", archive), { ok: false, code: "MOVE_NOT_ALLOWED" });
  assert.deepEqual(await f.openers("pair/plain.md"), ["owner", "ann", "ben"]);
  assert.deepEqual(f.changes(), []);
  const kept = await f.archiveAs("ann", "pair/for-ann.md", archive);
  assert.equal(kept.ok, true);
  assert.deepEqual(await f.openers(kept.to), ["owner", "ann"]);
  const byOwner = await f.archiveAs(null, "pair/plain.md", archive);
  assert.equal(byOwner.ok, true);
  assert.deepEqual(await f.openers(byOwner.to), ["owner"]);
});

test("a folder holding something its mover cannot see answers as it did, whatever the destination", async () => {
  const f = await ready();
  for (const to of ["open/hides", "just/hides", "pair/box/hides"]) {
    assert.deepEqual(await f.moveAs("ann", "pair/hides", to), { ok: false, code: "HIDDEN" }, to);
  }
  assert.deepEqual(f.changes(), []);
});

test("an editor's batch with one such move moves nothing", async () => {
  const f = await ready();
  const answer = await f.moveAs("ann", ["pair/for-ann.md", "pair/plain.md"], ["open/a.md", "open/b.md"], "ws.write.moveMany");
  assert.equal(answer.ok, false);
  assert.equal(answer.code, "MOVE_NOT_ALLOWED");
  assert.equal(answer.index, 1);
  assert.deepEqual(await f.openers("pair/for-ann.md"), ["owner", "ann"]);
  assert.deepEqual(await f.openers("open/a.md"), []);
  assert.deepEqual(f.changes(), []);
});

const WHOLE = { wholeFolder: true };

test("a note a folded twin's setting held back stays held back where its new folder is open to more people", async () => {
  const f = await ready(null, { "pair/tw.md": null, "pair/TW.md": { base: "private", grantees: [] } });
  assert.deepEqual(await f.openers("pair/tw.md"), ["owner"]);
  assert.equal((await f.move("pair/tw.md", "solo/tw.md", "private", [], WHOLE)).ok, true);
  assert.deepEqual(await f.openers("solo/tw.md"), ["owner"]);
});

test("a note, and one inside a folder, that lands beside a folded twin does not take the twin's list", async () => {
  const twins = { closed: { base: "private", grantees: [] }, "closed/box": null, "closed/box/a.md": { base: "private", grantees: [viewer("cal"), guest] }, "closed/box/Sub": null, "closed/box/Sub/b.md": { base: "private", grantees: [viewer("cal"), guest] }, "closed/Box": null, "held/a.md": null, "held/Sub": null, "held/Sub/b.md": null };
  const f = await ready(null, twins);
  assert.equal((await f.move("held/a.md", "closed/Box/a.md", "private", [], WHOLE)).ok, true);
  assert.deepEqual(await f.openers("closed/Box/a.md"), ["owner"]);
  assert.equal((await f.move("held/Sub", "closed/Box/Sub", "private", [], WHOLE)).ok, true);
  assert.deepEqual(await f.openers("closed/Box/Sub/b.md"), ["owner"]);
});

test("archiving a shared folder into one already in the archive keeps who could open what was inside", async () => {
  const f = await ready(null, { archive: { base: "private", grantees: [] }, "archive/just": { base: "private", grantees: [guest] }, "archive/just/old.md": null });
  const answer = await f.move("just", undefined, "private", [], { ...WHOLE, archive: { root: "archive", roots: ["archive"], merge: true } });
  assert.equal(answer.ok, true);
  assert.deepEqual(await f.openers("archive/just/plain.md"), ["owner", "ann"]);
  assert.deepEqual(await f.openers("archive/just/old.md"), ["owner", "guest"]);
});
