// The half of a workspace's head that moves only when what a reader may see is decided differently
// (`src/workspaceStore/treeHead.js` `accessMark`): the app lists at once for it, and waits five minutes for the rest
// (SUPA-203). A share taken back, a note or folder made private, a move into a private folder and a group left must
// each move it; a save, and a change to somebody else's access, must not.
//
// Sabotage record (2026-12-24), each run and seen to fail:
// - `accessMark` answering "" fails "a note or folder this reader loses", "home object" and "home convex".
// - `movedNarrower` answering false fails "a note moved into a private folder".
// - `inside` asking about `<folder>/x` fails "a folder with an ordinary name"; a constant secret fails "no plain digest".
// - `renamed` left out of `ws.apply`, or a whole copy not counted (`changed` in `treeSockets.js`), fails "a note moved".
// - dropping `judgedAgain` from `members.remove` fails "a member removed".
// - dropping `judgedAgain` from `members.put` in `accessWatch.js` fails "home object".
import { test } from "node:test";
import assert from "node:assert/strict";

import { headAccess } from "../../../packages/shared/src/treeFrames.cjs";
import { ACCESS_HOMES, ACCESS_OPS } from "../src/workspaceStore/access.js";
import { watchMembers } from "../src/workspaceStore/accessWatch.js";
import { workspaceMembers } from "../src/workspaceStore/members.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { texObjects } from "../src/texStore/objects.js";
import { treeSockets, TREE_READER_HEADER } from "../src/workspaceStore/treeSockets.js";
import { movedNarrower } from "../src/workspaceStore/treeHead.js";
import { durableSqlite } from "./durableSqlite.mjs";
import { HELD, NEW, object, OPEN } from "./pushedObject.mjs";

const WS = "ws_one";
const ROWS = [
  { id: "d-projects", path: "projects", kind: "folder", at: 1 },
  { id: "d-private", path: "private", kind: "folder", at: 1 },
  { id: "n-plan", path: "projects/plan.md", kind: "file", etag: "e1", at: 1 },
  { id: "n-design", path: "projects/design.md", kind: "file", etag: "e1", at: 1 },
  { id: "n-own", path: "private/own.md", kind: "file", etag: "e1", at: 1 },
];
const TEAM_FOLDER = [{ prefix: "projects", visibility: "team" }, { prefix: "private", visibility: "private" }];
const DESIGN = [{ path: "projects/design.md", visibility: "@design" }];
const rules = (accessVersion, { folders = TEAM_FOLDER, notes = DESIGN } = {}) => ({ etag: `r${accessVersion}`, accessVersion, folders, notes });

function socket() {
  return {
    sent: [], readyState: 1, held: null,
    send(frame) { this.sent.push(JSON.parse(frame)); },
    close() { this.readyState = 3; },
    serializeAttachment(value) { this.held = structuredClone(value); },
    deserializeAttachment() { return this.held; },
  };
}

/** One object as `workspaceStore.js` wires it. `pass` runs the head pass a change scheduled, and nothing if none was. */
function world() {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  rows.pinWorkspace(WS);
  rows.put(ROWS);
  rows.putRules(rules(1));
  rows.setHome("object");
  const store = { sql, rows, objects: texObjects(sql), members: workspaceMembers(sql), transact, reach: () => ({ call: async () => ({}) }) };
  const accepted = [];
  const state = { acceptWebSocket: (ws) => accepted.push(ws), getWebSockets: () => accepted.filter((ws) => ws.readyState === 1) };
  let asked = 0;
  const tree = treeSockets(state, sql, store, {
    now: () => 1_000_000,
    pair: () => [socket(), socket()],
    schedule: () => (asked += 1),
    upgraded: (client) => ({ status: 101, webSocket: client }),
  });
  store.onTreeChange = (change) => tree.changed(change);
  const access = { provide() {}, changed() {}, lockOut() {}, readers: () => [] };
  watchMembers(store, access, {}, { profilesFor: async () => new Map(), judgedAgain: () => tree.notice({ all: true }) });
  const open = async (reader) => {
    // What setting the world up scheduled runs first, so `pass` sees only what comes after.
    await tree.flushHeads();
    const asking = { scope: "team", groups: [], deadline: 2_000_000, ...reader };
    tree.accept(new Request("https://x/tree", { headers: { [TREE_READER_HEADER]: JSON.stringify(asking) } }));
    const ws = accepted.at(-1);
    await tree.message(ws, JSON.stringify({ t: "watch", folders: [], head: true }));
    asked = 0;
    return ws;
  };
  const call = async (op, fields) => {
    const answer = await serveWorkspaceStore(store, new Request("https://x/", {
      method: "POST",
      headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
      body: JSON.stringify({ ...fields, workspaceId: WS }),
    }));
    assert.equal(answer.status, 200, await answer.clone().text());
  };
  const pass = async () => {
    if (asked === 0) return;
    asked = 0;
    await tree.flushHeads();
  };
  return { store, tree, open, call, pass };
}
const token = (ws) => ws.sent.filter((frame) => frame.t === "head").at(-1).token;

test("a save moves the head and not its access half", async () => {
  const w = world();
  const team = await w.open();
  const before = token(team);
  await w.call("ws.rows.put", { rows: [{ ...ROWS[2], etag: "e2", at: 2 }, { id: "n-new", path: "projects/new.md", kind: "file", etag: "e1", at: 2 }] });
  await w.pass();
  assert.notEqual(token(team), before);
  assert.equal(headAccess(token(team)), headAccess(before));
  assert.match(headAccess(before), /^[0-9a-f]{32}$/);
});

test("a note or folder this reader loses moves the access half; somebody else's access does not", async () => {
  const w = world();
  const team = await w.open();
  const seen = [headAccess(token(team))];
  const next = async (version, change) => {
    await w.call("ws.rules.put", { rules: rules(version, change) });
    await w.pass();
    return headAccess(token(team));
  };
  // The group's note goes to another group: this reader never saw it and still does not.
  assert.equal(await next(2, { notes: [{ path: "projects/design.md", visibility: "@sales" }] }), seen[0]);
  // One note made private, then the whole folder, then the note shared with everyone and taken back again.
  const plan = (visibility) => ({ notes: [...DESIGN, { path: "projects/plan.md", visibility }] });
  const closed = [{ prefix: "projects", visibility: "private" }, { prefix: "private", visibility: "private" }];
  for (const [version, change] of [[3, plan("private")], [4, { folders: closed }], [5, { folders: closed, ...plan("team") }], [6, { folders: closed }]]) {
    const now = await next(version, change);
    assert.notEqual(now, seen.at(-1), `rules ${version}`);
    seen.push(now);
  }
});

test("a folder with an ordinary name cannot answer for the folder it is in", async () => {
  const w = world();
  const team = await w.open();
  const inner = { prefix: "projects/x", visibility: "private" };
  await w.call("ws.rules.put", { rules: rules(2, { folders: [...TEAM_FOLDER, inner], notes: [] }) });
  await w.pass();
  const before = headAccess(token(team));
  await w.call("ws.rules.put", { rules: rules(3, { folders: [{ prefix: "projects", visibility: "private" }, TEAM_FOLDER[1], inner], notes: [] }) });
  await w.pass();
  assert.notEqual(headAccess(token(team)), before);
});

test("the access half is no plain digest of the rules, so nobody can test a guess at a hidden name", async () => {
  // Two workspaces with the same rules and rows: only what each object keeps to itself differs.
  const [one, other] = [world(), world()];
  const [a, b] = [await one.open(), await other.open()];
  assert.notEqual(headAccess(token(a)), headAccess(token(b)));
  assert.equal(headAccess(token(await one.open())), headAccess(token(a)), "and it is the same after a reconnect");
});

test("a note moved into a private folder moves the access half, by the object's own move or a push; a trash does not", async () => {
  const w = world();
  const team = await w.open();
  let last = headAccess(token(team));
  await w.call("ws.rows.put", { rows: [{ ...ROWS[2], path: "private/plan.md", at: 2 }] });
  await w.pass();
  assert.notEqual(headAccess(token(team)), last);
  last = headAccess(token(team));
  // The control plane's push, with no rule in it, and a whole copy, which does not say what moved.
  await w.call("ws.apply", { rows: [{ ...ROWS[3], path: "private/design.md", at: 3 }], removed: [], at: 3, rules: {} });
  await w.pass();
  assert.notEqual(headAccess(token(team)), last);
  last = headAccess(token(team));
  await w.call("ws.rows.snapshot", { epoch: 9, rows: ROWS, last: true, mode: "merge" });
  await w.pass();
  assert.notEqual(headAccess(token(team)), last);
  last = headAccess(token(team));
  const moved = async (from, to) => {
    w.store.onTreeChange({ paths: [from, to], rules: false, renamed: [{ from, to }] });
    await w.tree.flushHeads();
  };
  await moved("projects/plan.md", ".context/trash/plan.md");
  await moved("projects/plan.md", "projects/plan-2.md");
  await moved("private/plan.md", "projects/plan.md");
  // Nothing visible changed for this reader in this fixture's rows, so any head sent would be the mark's.
  assert.equal(headAccess(token(team)), last);
  await moved("projects/plan.md", "private/plan.md");
  assert.notEqual(headAccess(token(team)), last);
});

const MEMBER = { userId: "u1", personalWorkspaceId: "p1", role: "member" };
const put = (w, groups, at) =>
  w.call(ACCESS_OPS.MEMBERS_PUT, { workspace: { slug: "team", kind: "shared" }, rows: [{ ...MEMBER, groups, at }] });

test("home object: leaving a group, or its deletion, tells the open socket now", async () => {
  const w = world();
  await put(w, ["design"], 1);
  w.store.members.setHome(ACCESS_HOMES.OBJECT);
  const ws = await w.open({ userId: "u1", groups: ["@design"] });
  const before = token(ws);
  // Both a removal and a deleted group arrive as each member's row without the group (`accessHandOff/ungroup.ts`).
  await put(w, [], 2);
  await w.pass();
  assert.equal(ws.readyState, 1, "still a member, so the socket stays");
  assert.notEqual(headAccess(token(ws)), headAccess(before));
});

test("home object: a member removed is told now too, by the object asking every open socket again", async () => {
  const w = world();
  await put(w, ["design"], 1);
  w.store.members.setHome(ACCESS_HOMES.OBJECT);
  const ws = await w.open({ userId: "u1", groups: ["@design"] });
  w.store.members.remove("members", ["u1"], 2);
  await w.pass();
  assert.equal(ws.readyState, 3, "closed, so it goes back through the gateway, which refuses it");
});

test("home convex: the group is gone from the reader the next socket opens with, and its access half differs", async () => {
  const w = world();
  const before = await w.open({ groups: ["@design"] });
  const after = await w.open({ groups: [] });
  assert.notEqual(headAccess(token(after)), headAccess(token(before)));
  // Leaving a group that opened nothing costs the device nothing.
  const other = await w.open({ groups: ["@sales"] });
  assert.equal(token(other), token(after));
});

test("a head from before the access half says nothing about access", () => {
  assert.equal(headAccess("ab".repeat(16)), null);
  assert.equal(headAccess(""), null);
  assert.equal(headAccess(undefined), null);
});

test("the object's own moves say where each note went, a batch that also changed the rules included", async () => {
  // Sabotage: `renamed` left out of the `rules: true` change in `serveWrites.js` `treeChanged` fails this.
  const vault = { token: "row-vault", kind: "folder", path: "vault", base: "private", grantees: [] };
  const o = await object();
  o.store.rows.put([
    { id: "row-vault", path: "vault", kind: "folder", at: 1 },
    { id: "row-open", noteId: NEW, path: "areas/open.md", kind: "file", storageKey: `notes/${NEW}.md`, etag: "e2", at: 1 },
  ]);
  await o.push(110, { rows: [OPEN, HELD, vault] });
  const told = [];
  o.store.onTreeChange = (change) => told.push(change);
  const moves = [{ from: "areas/plan.md", to: "areas/offer.md" }, { from: "areas/open.md", to: "vault/open.md" }];
  await o.write("ws.write.moveMany", { moves, scope: "private", groups: [], userId: "u1" }, 400);
  assert.equal(told.length, 1);
  assert.equal(told[0].rules, true, "the renamed private note's rule moved with it");
  assert.ok(movedNarrower(o.store.rows.rules("member"), told[0].renamed), "and the other note went somewhere private");
  told.length = 0;
  await o.rename("vault/open.md", "vault/kept.md", 500);
  assert.equal(movedNarrower(o.store.rows.rules("member"), told[0].renamed), false, "it was private already");
});
