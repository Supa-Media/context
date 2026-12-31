// Who else opens a workspace kept on a Mac: the real gateway, relay and workspace object, over a stand-in Mac that
// holds each command to the settings it came with, as the engine does (`engine/src/people/tests.rs`).
import assert from "node:assert/strict";
import test from "node:test";
import { moving } from "./hostingMove.helpers.mjs";
import { workspaceId } from "./moveLinks.helpers.mjs";
import { localWorld } from "./localWorld.mjs";
import { serveWrites } from "../src/workspaceStore/serveWrites.js";

const said = async (response) => {
  const { status } = await response;
  return { status, ...(await (await response).json()) };
};
const TEAM_ONLY = { grant: { scopes: ["context:read", "context:write"] } };

/** One made on a Mac: `shared/open.md`, `shared/deep/in.md` and `mine.md`, none of it shared yet. */
async function born() {
  const w = localWorld();
  await w.connect();
  const make = async (name, kind, parent) => (await said(w.app({ op: "create", name, kind, private: true, ...(parent ? { parent } : {}), ...(kind === "note" ? { markdown: `words of ${name}` } : {}) }))).result.id;
  const shared = await make("shared", "folder");
  const deep = await make("deep", "folder", shared);
  const ids = { shared, deep, open: await make("open.md", "note", shared), in: await make("in.md", "note", deep), mine: await make("mine.md", "note") };
  return helped({ ...w, ids });
}

function helped(w) {
  const share = async (id, base, people = [], who = "owner", extra = {}) => {
    const { result } = await said(w.app({ op: "access", ids: [id] }));
    return await said(w.app({ op: "share", id, kind: "folder", base, people, expected: result?.version ?? 0, ...extra }, who));
  };
  const sees = async (who, more) => (await said(w.app({ op: "query" }, who, more))).result?.map(({ path }) => path).sort();
  return { ...w, share, sees, read: async (who, id, more) => (await said(w.app({ op: "read", id }, who, more))).status };
}

/** One that moved: a real object whose rules say who read what, and the Mac that has its notes. */
async function moved(before = async () => {}) {
  const m = await moving({ "projects/a.md": "# A\n", "projects/plans/b.md": "# B\n", "hr/pay.md": "secret\n" });
  await m.w.client.members.put(["partner", "member"].map((userId) => ({ userId, personalWorkspaceId: `ws_${userId}`, role: userId === "member" ? "member" : "owner", groups: [], at: 1 })), { workspace: { slug: "team", kind: "shared" } });
  await before(m);
  const items = await m.toMac();
  const w = localWorld({ store: m.w.raw, sql: m.w.raw.sql, workspaceId });
  w.mac.hold(items.map((item) => ({ ...item, text: `words of ${item.path}` })));
  assert.equal((await w.connect()).status, 200);
  return helped({ ...w, m, id: Object.fromEntries(items.map(({ path, id }) => [path, id])) });
}

test("nothing made on a computer is anybody else's until its owner shares it, by id and never by name", async () => {
  const w = await born();
  for (const who of ["editor", "member", "partner"]) assert.deepEqual(await w.sees(who), [], who);
  assert.equal((await w.share(w.ids.shared, "team")).status, 200);
  for (const who of ["editor", "member"]) assert.deepEqual(await w.sees(who), ["shared/deep/in.md", "shared/open.md"], who);
  const { result } = await said(w.app({ op: "read", id: w.ids.open }, "member"));
  assert.deepEqual([result.markdown, result.node.team, result.node.editable], ["words of open.md", true, false]);
  assert.deepEqual((await said(w.app({ op: "access", ids: [w.ids.open, w.ids.shared] }))).result, { at: w.ids.shared, base: "team", people: [], version: 0 });
  // What the cloud keeps and what it sends say ids and people.
  assert.doesNotMatch(JSON.stringify([w.config.rules, w.objectNamed("workspace:ws_local").relay.people.kept()]), /open\.md|mine|words|"shared"|deep/);
});

test("a named person and a group open what they are named on, as far as it says", async () => {
  const w = await born();
  w.people.partner.at(-1).role = "member";
  w.people.partner.at(-1).grantedNames = ["design"];
  await w.share(w.ids.deep, "private", [{ kind: "user", id: "member", role: "edit" }, { kind: "group", id: "g1", name: "Design", role: "view" }]);
  const save = (who, expected) => w.app({ op: "save", id: w.ids.in, expected, markdown: "x" }, who);
  assert.deepEqual([await w.sees("member"), await w.sees("partner"), await w.sees("editor")], [["shared/deep/in.md"], ["shared/deep/in.md"], []]);
  assert.deepEqual([(await save("member", 1)).status, (await save("partner", 2)).status, (await save("editor", 2)).status], [200, 403, 404]);
  // Out of the group, and off the list: the next call.
  w.people.partner.at(-1).grantedNames = [];
  await w.share(w.ids.deep, "private", []);
  assert.deepEqual([await w.sees("member"), await w.sees("partner")], [[], []]);
});

test("a connection that may only read is told so, and changes nothing", async () => {
  const w = await born();
  await w.share(w.ids.shared, "team");
  const reads = { grant: { scopes: ["context:read"] } };
  assert.equal((await said(w.app({ op: "read", id: w.ids.open }, "editor"))).result.node.editable, true);
  assert.equal((await said(w.app({ op: "read", id: w.ids.open }, "editor", reads))).result.node.editable, false);
  assert.equal((await w.app({ op: "save", id: w.ids.open, expected: 1, markdown: "x" }, "editor", reads)).status, 403);
});

test("a private note and a guessed id are the same answer, and lists, searches and paths never name one", async () => {
  const w = await born();
  await w.share(w.ids.shared, "team");
  await w.share(w.ids.deep, "private");
  for (const who of ["member", "editor"]) {
    const closed = await said(w.app({ op: "read", id: w.ids.in }, who));
    assert.deepEqual(closed, { status: 404, error: "not_found" });
    for (const command of [{ op: "read", id: "row-999" }, { op: "read", id: w.ids.mine }, { op: "list", parent: w.ids.deep }, { op: "save", id: w.ids.mine, expected: 1, markdown: "x" }, { op: "trash", id: w.ids.in, expected: 1 }]) {
      assert.deepEqual(await said(w.app(command, who)), closed, JSON.stringify(command));
    }
    assert.deepEqual((await said(w.app({ op: "find", path: "shared/deep/in.md" }, who))).result, null);
    assert.deepEqual(await w.sees(who), ["shared/open.md"]);
    assert.doesNotMatch(JSON.stringify(await said(w.app({ op: "list", parent: w.ids.shared }, who))), /deep/);
  }
  // Commands that are the owner's alone.
  for (const command of [{ op: "history", id: w.ids.open }, { op: "trash", id: w.ids.open }, { op: "trash", id: w.ids.open, expected: 1, rules: {} }]) assert.equal((await w.app(command, "editor")).status, 400);
});

test("moving a note never opens it to more people", async () => {
  const w = await born();
  await w.share(w.ids.shared, "team");
  await w.share(w.ids.deep, "private", [{ kind: "user", id: "editor", role: "edit" }]);
  const move = (id, parent, expected = 1) => w.app({ op: "move", id, expected, parent, name: "moved.md" }, "editor");
  assert.equal((await move(w.ids.in, w.ids.shared)).status, 403);
  assert.equal((await move(w.ids.open, null)).status, 403);
  // The owner takes one out of an open folder, and puts another of their own in: neither is open where it lands.
  assert.equal((await w.app({ op: "move", id: w.ids.mine, expected: 1, parent: w.ids.shared, name: "mine.md" })).status, 200);
  assert.equal(await w.read("editor", w.ids.mine), 404);
});

test("sharing is an owner's alone, from the app, on what they were looking at", async () => {
  const w = await born();
  const change = { op: "share", id: w.ids.mine, kind: "note", base: "team", people: [], expected: 0 };
  for (const who of ["editor", "member", "stranger"]) for (const command of [change, { op: "access", ids: [w.ids.mine] }]) assert.equal((await w.app(command, who)).status, 403, who);
  assert.equal((await w.app(change, "owner", TEAM_ONLY)).status, 403);
  assert.equal((await w.app(change, "owner", { grant: { scopes: ["context:read", "context:private"] } })).status, 403);
  for (const wrong of [{ base: "public" }, { people: "all" }, { people: [{ kind: "user", id: "member" }] }, { people: [{ kind: "email", id: "a@example.test", role: "view" }] }, { people: [{ kind: "accounts", id: "accounts", role: "view" }] }, { kind: "file" }, { id: "" }]) {
    assert.equal((await w.app({ ...change, ...wrong })).status, 400, JSON.stringify(wrong));
  }
  assert.equal((await w.app({ ...change, id: "row-999" })).status, 404);
  assert.equal(w.objectNamed("workspace:ws_local").kept(), 0, "nothing is kept for a place that is not there");
  assert.equal((await w.app(change)).status, 200);
  assert.equal((await w.app({ ...change, base: "private" })).status, 409, "somebody else changed it since");
});

test("asleep: nothing new is opened, closing still works, and a member is told no name", async () => {
  const w = await born();
  await w.share(w.ids.shared, "team");
  w.config.time += 61_000;
  assert.deepEqual(await said(w.app({ op: "list" }, "member")), { status: 503, error: "mac_asleep", mac: null, seen: true });
  assert.equal((await w.share(w.ids.mine, "team")).status, 503);
  assert.equal((await w.share(w.ids.shared, "private")).status, 200);
  await w.connect();
  assert.deepEqual(await w.sees("member"), []);
});

test("an older Mac app, and two computers that both say they have it, serve nobody but their owner", async () => {
  const older = localWorld();
  await older.connect("owner", { headers: { "x-device-server": "" } });
  assert.deepEqual(await said(older.app({ op: "list" }, "member")), { status: 503, error: "mac_old" });
  assert.equal((await older.app({ op: "list" })).status, 200);
  const w = await born();
  await w.share(w.ids.shared, "team");
  await w.connect("partner", { headers: { "x-device-server": "b393b270-2015-41b4-86a8-28d8ced6ca54" } });
  assert.equal((await w.app({ op: "list" }, "member")).status, 503);
  assert.equal((await w.app({ op: "list" })).status, 200);
});

test("what was changed while the computer was answering is not answered by the older settings", async () => {
  const w = await born();
  await w.share(w.ids.shared, "team");
  const { people } = w.objectNamed("workspace:ws_local").relay;
  const close = () => people.keep({ id: w.ids.shared, kind: "folder", base: "private", people: [], version: Date.now() + 5 });
  w.config.onCommand = close;
  assert.deepEqual(await said(w.app({ op: "read", id: w.ids.open }, "member")), { status: 429, error: "busy" });
  people.clear();
  w.config.onCommand = null;
  await w.share(w.ids.shared, "team");
  w.config.onCommand = close;
  assert.deepEqual(await said(w.app({ op: "save", id: w.ids.open, expected: 1, markdown: "x" }, "editor")), { status: 504, error: "mac_uncertain" });
});

test("after a move everybody keeps exactly what the cloud let them see", async () => {
  const w = await moved();
  const open = ["projects/a.md", "projects/plans/b.md"];
  assert.deepEqual([await w.sees("member"), await w.sees("editor"), await w.sees("partner")], [open, open, ["hr/pay.md", ...open]]);
  assert.equal(await w.read("member", w.id["hr/pay.md"]), 404);
  assert.equal((await w.app({ op: "save", id: w.id["projects/a.md"], expected: 1, markdown: "x" }, "member")).status, 403);
  assert.equal((await w.app({ op: "save", id: w.id["projects/a.md"], expected: 1, markdown: "x" }, "editor")).status, 200);
  // The session still names them, and says they own it: the object's own members decide.
  w.people.member.at(-1).role = "owner";
  assert.deepEqual(await w.sees("member"), open);
  await w.m.w.client.members.remove(["member"], Date.now(), { workspace: { slug: "team", kind: "shared" } });
  assert.deepEqual(await said(w.app({ op: "list" }, "member")), { status: 403, error: "forbidden" });
  assert.equal((await w.share(w.id["hr/pay.md"], "team", [], "member")).status, 403);
});

test("a member named on a note before the move keeps it, though their session brings no name", async () => {
  const w = await moved(async ({ w: { raw } }) => {
    const shared = await serveWrites(raw, "ws.write.sharing", { workspaceId, workspaceKind: "shared", path: "hr/pay.md", kind: "file", base: "private", grantees: [{ userId: "member", role: "view" }], resolved: [{ handle: "member", grantee: { kind: "user", id: "member" } }], actor: { role: "owner", userId: "owner", clientId: "context_console" } }, Date.now());
    assert.equal((await shared.json()).ok, true);
  });
  assert.deepEqual(w.people.member.at(-1).grantedNames ?? [], []);
  assert.deepEqual(await w.sees("member"), ["hr/pay.md", "projects/a.md", "projects/plans/b.md"]);
  assert.equal((await w.app({ op: "save", id: w.id["hr/pay.md"], expected: 1, markdown: "x" }, "member")).status, 403);
  assert.deepEqual(await w.sees("editor"), ["projects/a.md", "projects/plans/b.md"]);
});

test("removed while the computer is answering, and a computer that isn't the one it moved to", async () => {
  const w = await moved();
  let gone = null;
  w.config.onCommand = () => { gone ??= w.m.w.raw.members.remove("members", ["member"], Date.now() + 1); };
  assert.equal(await w.read("member", w.id["projects/a.md"]), 403);
  w.config.onCommand = null;
  await w.connect("owner", { headers: { "x-device-server": "b393b270-2015-41b4-86a8-28d8ced6ca54" } });
  assert.equal((await w.app({ op: "list" }, "editor")).status, 503);
});

test("back in the cloud, its rules say what the owner shared and closed on the computer", async () => {
  const w = await moved();
  const { m } = w;
  assert.equal((await w.share(w.id.hr, "team")).status, 200);
  assert.equal((await w.share(w.id["projects/a.md"], "private", [], "owner", { kind: "note" })).status, 200);
  assert.deepEqual(await w.sees("member"), ["hr/pay.md", "projects/plans/b.md"]);
  await m.approve("cloud");
  const local = (await m.listed()).filter(({ kind }) => kind === "note");
  const back = await m.back(local, { folders: { [w.id.hr]: "hr" }, closed: [w.id["projects/plans/b.md"]] });
  assert.equal(back.ok, true, JSON.stringify(back));
  const team = Object.fromEntries((await m.listed()).filter(({ kind }) => kind === "note").map((item) => [item.path, item.team]));
  assert.deepEqual(team, { "hr/pay.md": true, "projects/a.md": false, "projects/plans/b.md": false });
  assert.equal(m.w.raw.macPeople.kept().length, 0);
  // Live in the cloud again: a Mac that is still connected answers nobody else from its old copy.
  assert.equal((await w.app({ op: "list" }, "editor")).status, 503);
});

test("a group the cloud's own list keeps by id alone can stay on it, and no other nameless one can be added", async () => {
  const w = await moved();
  const { raw } = w.m.w;
  const plans = w.id["projects/plans"];
  const judged = raw.access.judged;
  raw.access.judged = () => [{ noteId: plans, kind: "folder", base: "private", grantees: [{ kind: "group", id: "g1", role: "view" }] }];
  const group = (id) => ({ kind: "group", id, role: "edit" });
  assert.equal((await w.share(plans, "private", [group("g9")])).status, 400);
  assert.equal((await w.share(plans, "team", [group("g1")])).status, 200);
  raw.access.judged = judged;
  assert.deepEqual(raw.macPeople.kept().map(({ id, people }) => [id, people.map((held) => held.id)]), [[plans, ["g1"]]]);
});

test("back in the cloud, what was shared and then moved out of reach on the computer stays closed", async () => {
  const w = await moved();
  const { m } = w;
  // Shared by itself, then moved: the Mac says neither is where it was let in.
  assert.equal((await w.share(w.id["projects/a.md"], "team", [], "owner", { kind: "note" })).status, 200);
  assert.equal((await w.share(w.id["projects/plans"], "private", [{ kind: "user", id: "member", role: "view" }])).status, 200);
  await m.approve("cloud");
  const moves = [{ op: "move", id: w.id["projects/a.md"], path: "hr/a.md" }, { op: "move", id: w.id["projects/plans"], path: "projects/old" }];
  assert.deepEqual((await m.apply(moves)).results, [{ ok: true }, { ok: true }]);
  const local = (await m.listed()).filter(({ kind }) => kind === "note");
  const back = await m.back(local, { folders: { [w.id["projects/plans"]]: "projects/old" }, closed: [w.id["projects/a.md"], w.id["projects/plans"]] });
  assert.equal(back.ok, true, JSON.stringify(back));
  const now = Object.fromEntries((await m.listed()).map((item) => [item.path, item.team]));
  assert.equal(now["hr/a.md"], false);
  assert.equal(now["projects/old/b.md"], false);
  // Nobody's list opens either of them any more.
  const { folders, notes } = m.w.raw.rows.rules("member");
  assert.equal(folders.find(({ prefix }) => prefix === "projects/old").visibility, "private");
  assert.equal(notes.find(({ path }) => path === "hr/a.md").visibility, "private");
});

test("another workspace's people, notes and settings are another object's", async () => {
  const w = await born();
  await w.share(w.ids.shared, "team");
  for (const workspaceId of ["ws_cloud", "ws_owner", "ws_elsewhere"]) assert.equal((await w.app({ op: "read", id: w.ids.open }, "member", { workspaceId })).status, 403);
  assert.equal((await w.app({ op: "read", id: w.ids.open }, "stranger")).status, 403);
});
