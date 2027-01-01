// `ws.write.move` with `wholeFolder` (`files.whole-folder-moves`, `workspaceStore/moveWrites.js`): a folder move or
// archive carries hidden rows with their access records, and the caller's answer names and counts only what it sees.
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { effectiveVisibility } from "../src/privacy/engine.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { durableSqlite } from "./durableSqlite.mjs";

const WS = "ws_one";
const OWNER = { scope: "private" };
const TEAM = { scope: "team" };
const HIDDEN = "0190aaaa-0000-7000-8000-0000000000a2";
const TAKEN = "0190aaaa-0000-7000-8000-0000000000b3";
const VISIBLE = "0190aaaa-0000-7000-8000-0000000000a1";

const ROWS = [
  { id: "row-projects", path: "projects", kind: "folder", at: 1 },
  { id: "row-pack", path: "projects/pack", kind: "folder", at: 1 },
  { id: "row-pack-visible", noteId: VISIBLE, path: "projects/pack/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
  { id: "row-pack-hidden", noteId: HIDDEN, path: "projects/pack/hidden.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
  { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
  { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
  { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
  { id: "row-arch-taken", noteId: TAKEN, path: "archive/projects/pack/a.md", kind: "file", storageKey: "notes/t.md", etag: "e-t", at: 2 },
];

const SET_ROWS = [
  { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
  { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
];

function objectStore(baseRows = ROWS) {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  rows.pinWorkspace(WS);
  rows.put(baseRows);
  const access = workspaceAccess(sql);
  const mirror = mirrorOutbox(sql);
  const store = {
    sql, rows, access, mirror, transact, objects: texObjects(sql),
    flushMirror: async () => ({ done: true }),
    mirrorSoon: () => {},
  };
  return { store, mirror };
}

const setOf = (version, rows, extra = {}) => ({ version, rows, pending: [], accounts: false, sealsChats: false, moving: 0, ...extra });
const toAccessRow = (row) => ({ path: row.path, noteId: row.token, kind: row.kind, grantees: row.grantees, ...(row.base ? { base: row.base } : {}) });
const byKey = (key) => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);

function rendered(rows, audience, accessVersion) {
  const { rules, overrides } = renderAccess(withChatSeal(rows.map(toAccessRow)), audience);
  return {
    accessVersion,
    folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })).sort(byKey("prefix")),
    notes: [...overrides].map(([path, visibility]) => ({ path, visibility })).sort(byKey("path")),
  };
}

async function push(store, set) {
  const rules = { member: rendered(set.rows, "member", set.version), guest: rendered(set.rows, "guest", set.version) };
  const request = new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
    body: JSON.stringify({ workspaceId: WS, rows: [], removed: [], at: 1, rules, access: set }),
  });
  const response = await serveWorkspaceStore(store, request);
  assert.equal(response.status, 200);
  return response.json();
}

function callMove(store, fields) {
  const request = new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.write.move" })) },
    body: JSON.stringify({ workspaceId: WS, ...fields }),
  });
  return serveWorkspaceStore(store, request);
}

const pathOf = (store, id) => store.rows.get([id])[0].path;
const queued = (mirror) => mirror.pending(20).map((entry) => entry.change);

test("whole-folder move carries hidden rows unchanged and counts only what the caller sees", async () => {
  const { store, mirror } = objectStore();
  const set = setOf(5, [
    ...SET_ROWS,
    { token: HIDDEN, kind: "file", path: "projects/pack/hidden.md", base: "private", grantees: [] },
  ]);
  await push(store, set);
  mirror.pending(50);

  // Without the switch, today's refusal and nothing moves.
  const refused = await (await callMove(store, { from: "projects/pack", to: "projects/other", ...TEAM })).json();
  assert.deepEqual(refused, { ok: false, code: "HIDDEN" });
  assert.equal(pathOf(store, "row-pack"), "projects/pack");

  const answer = await (await callMove(store, { from: "projects/pack", to: "projects/moved", ...TEAM, wholeFolder: true })).json();
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.count, 2, "the folder and the note this caller sees");
  assert.deepEqual(answer.files, [{ from: "projects/pack/a.md", to: "projects/moved/a.md" }]);
  assert.equal(pathOf(store, "row-pack"), "projects/moved");
  assert.equal(pathOf(store, "row-pack-hidden"), "projects/moved/hidden.md");
  // The hidden note keeps its private base at its new name.
  const member = rendered(set.rows, "member", 5);
  assert.ok(member.notes.some((note) => note.path === "projects/pack/hidden.md" && note.visibility === "private"));
  const again = await (await callMove(store, { from: "projects/moved", to: "projects/again", ...TEAM, wholeFolder: true })).json();
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.equal(pathOf(store, "row-pack-hidden"), "projects/again/hidden.md");
});

test("whole-folder archive merge lets a hidden name at the destination take the number and forwards it", async () => {
  const { store, mirror } = objectStore();
  const set = setOf(5, [
    ...SET_ROWS,
    { token: HIDDEN, kind: "file", path: "projects/pack/hidden.md", base: "private", grantees: [] },
    { token: TAKEN, kind: "file", path: "archive/projects/pack/a.md", base: "private", grantees: [] },
  ]);
  await push(store, set);
  mirror.pending(50);

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.to, "archive/projects/pack");
  assert.equal(answer.count, 1);
  assert.deepEqual(answer.files, [{ from: "projects/pack/a.md", to: "archive/projects/pack/a.md" }]);
  assert.equal(pathOf(store, "row-pack-visible"), "archive/projects/pack/a.md");
  assert.equal(pathOf(store, "row-arch-taken"), "archive/projects/pack/a (2).md");
  assert.equal(pathOf(store, "row-pack-hidden"), "archive/projects/pack/hidden.md");
  assert.deepEqual(answer.moves, [{ from: "projects/pack/a.md", to: "archive/projects/pack/a.md", kind: "note" }]);
  assert.ok(answer.carriedMoves.some((move) => move.from === "archive/projects/pack/a.md" && move.to === "archive/projects/pack/a (2).md"));
  assert.ok(answer.carriedMoves.some((move) => move.from === "projects/pack/hidden.md" && move.to === "archive/projects/pack/hidden.md"));
  // One audit line for the caller, counting the one visible file moved.
  const audit = queued(mirror).flatMap((change) => change.record?.audit ? [change.record.audit] : []);
  assert.equal(audit.length, 1);
  assert.equal(audit[0].files, 1);
});

test("an owner's whole-folder move is unchanged by the switch", async () => {
  const { store } = objectStore();
  await push(store, setOf(5, [...SET_ROWS, { token: HIDDEN, kind: "file", path: "projects/pack/hidden.md", base: "private", grantees: [] }]));
  const answer = await (await callMove(store, { from: "projects/pack", to: "projects/moved", ...OWNER, wholeFolder: true })).json();
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-pack-hidden"), "projects/moved/hidden.md");
});

test("whole-folder archive of a folder the caller sees as empty lands as an empty one does, hidden rows or not", async () => {
  const { store } = objectStore();
  store.rows.put([
    { id: "row-empty", path: "projects/empty", kind: "folder", at: 1 },
    { id: "row-arch-empty", path: "archive/projects/empty", kind: "folder", at: 1 },
    { id: "row-hidden-only", path: "projects/hidden-only", kind: "folder", at: 1 },
    { id: "row-hidden-child", noteId: "0190aaaa-0000-7000-8000-0000000000c5", path: "projects/hidden-only/hidden.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
    { id: "row-arch-hidden", path: "archive/projects/hidden-only", kind: "folder", at: 1 },
  ]);
  const set = setOf(5, [
    ...SET_ROWS,
    { token: "0190aaaa-0000-7000-8000-0000000000c5", kind: "file", path: "projects/hidden-only/hidden.md", base: "private", grantees: [] },
  ]);
  await push(store, set);
  const archive = (from) => callMove(store, { from, archive: { root: "archive", roots: ["archive"], merge: true }, ...TEAM, wholeFolder: true }).then((r) => r.json());

  const empty = await archive("projects/empty");
  const hidden = await archive("projects/hidden-only");

  assert.equal(empty.ok, true, JSON.stringify(empty));
  assert.equal(hidden.ok, true, JSON.stringify(hidden));
  // Both move the folder whole to the numbered name beside the folder already in Archive, with the same reply.
  assert.equal(empty.to, "archive/projects/empty (2)");
  assert.equal(hidden.to, "archive/projects/hidden-only (2)");
  assert.equal(hidden.count, empty.count);
  assert.deepEqual(hidden.files, empty.files);
  assert.equal(pathOf(store, "row-empty"), "archive/projects/empty (2)");
  assert.equal(pathOf(store, "row-hidden-only"), "archive/projects/hidden-only (2)");
  assert.equal(pathOf(store, "row-hidden-child"), "archive/projects/hidden-only (2)/hidden.md");
  assert.equal(pathOf(store, "row-arch-hidden"), "archive/projects/hidden-only");
});

test("whole-folder archive displaces a hidden destination folder to a numbered name and lands at the plain one", async () => {
  const { store } = objectStore();
  store.rows.put([
    { id: "row-src", path: "projects/srcpack", kind: "folder", at: 1 },
    { id: "row-src-note", noteId: VISIBLE, path: "projects/srcpack/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-arch-src", path: "archive/projects/srcpack", kind: "folder", at: 1 },
    { id: "row-arch-src-hidden", noteId: "0190aaaa-0000-7000-8000-0000000000c6", path: "archive/projects/srcpack/old.md", kind: "file", storageKey: "notes/t.md", etag: "e-t", at: 2 },
  ]);
  const set = setOf(5, [
    ...SET_ROWS,
    { token: "row-arch-src", kind: "folder", path: "archive/projects/srcpack", base: "private", grantees: [] },
  ]);
  await push(store, set);

  const answer = await (await callMove(store, {
    from: "projects/srcpack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.to, "archive/projects/srcpack");
  assert.equal(pathOf(store, "row-src"), "archive/projects/srcpack");
  assert.equal(pathOf(store, "row-src-note"), "archive/projects/srcpack/a.md");
  // The hidden folder already there takes the number and stays hidden.
  assert.equal(pathOf(store, "row-arch-src"), "archive/projects/srcpack (2)");
  assert.equal(pathOf(store, "row-arch-src-hidden"), "archive/projects/srcpack (2)/old.md");
});

test("a visible note inside a hidden folder merges into the archive folder and is counted", async () => {
  const { store, mirror } = objectStore();
  const N0 = "0190aaaa-0000-7000-8000-0000000000d1";
  const SECRET_HIDDEN = "0190aaaa-0000-7000-8000-0000000000d2";
  store.rows.put([
    { id: "row-secret", path: "projects/pack/secret", kind: "folder", at: 1 },
    { id: "row-secret-n0", noteId: N0, path: "projects/pack/secret/n0.md", kind: "file", storageKey: "notes/n0.md", etag: "e-n0", at: 1 },
    { id: "row-secret-hidden", noteId: SECRET_HIDDEN, path: "projects/pack/secret/hidden.md", kind: "file", storageKey: "notes/sh.md", etag: "e-sh", at: 1 },
    { id: "row-arch-secret", path: "archive/projects/pack/secret", kind: "folder", at: 1 },
  ]);
  const set = setOf(5, [
    ...SET_ROWS,
    { token: HIDDEN, kind: "file", path: "projects/pack/hidden.md", base: "private", grantees: [] },
    { token: "row-secret", kind: "folder", path: "projects/pack/secret", base: "private", grantees: [] },
    { token: N0, kind: "file", path: "projects/pack/secret/n0.md", base: "team", grantees: [] },
    { token: SECRET_HIDDEN, kind: "file", path: "projects/pack/secret/hidden.md", base: "private", grantees: [] },
  ]);
  await push(store, set);
  mirror.pending(50);

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.count, 2);
  assert.ok(answer.files.some((file) => file.from === "projects/pack/secret/n0.md" && file.to === "archive/projects/pack/secret/n0.md"));
  assert.equal(pathOf(store, "row-secret-n0"), "archive/projects/pack/secret/n0.md");
  assert.equal(pathOf(store, "row-secret-hidden"), "archive/projects/pack/secret/hidden.md");
  assert.equal(store.rows.byPath("archive/projects/pack/secret (2)"), null);
  const audit = queued(mirror).flatMap((change) => change.record?.audit ? [change.record.audit] : []);
  assert.equal(audit.length, 1);
  assert.equal(audit[0].files, 2);
});

test("a hidden note inheriting private from a hidden folder keeps its access when merged into a visible archive folder", async () => {
  const { store } = objectStore();
  const N0 = "0190aaaa-0000-7000-8000-0000000000d3";
  const SECRET_HIDDEN = "0190aaaa-0000-7000-8000-0000000000d4";
  store.rows.put([
    { id: "row-secret", path: "projects/pack/secret", kind: "folder", at: 1 },
    { id: "row-secret-n0", noteId: N0, path: "projects/pack/secret/n0.md", kind: "file", storageKey: "notes/n0.md", etag: "e-n0", at: 1 },
    { id: "row-secret-hidden", noteId: SECRET_HIDDEN, path: "projects/pack/secret/hidden.md", kind: "file", storageKey: "notes/sh.md", etag: "e-sh", at: 1 },
    { id: "row-arch-secret", path: "archive/projects/pack/secret", kind: "folder", at: 1 },
  ]);
  // The hidden note has no access record of its own: it inherits the secret folder's private setting.
  const set = setOf(5, [
    ...SET_ROWS,
    { token: "row-secret", kind: "folder", path: "projects/pack/secret", base: "private", grantees: [] },
    { token: N0, kind: "file", path: "projects/pack/secret/n0.md", base: "team", grantees: [] },
  ]);
  await push(store, set);

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-secret-n0"), "archive/projects/pack/secret/n0.md");
  assert.equal(pathOf(store, "row-secret-hidden"), "archive/projects/pack/secret/hidden.md");
  // The hidden note carries its own private record now that its folder stayed behind.
  const after = store.access.set();
  const live = store.access.liveOf();
  const member = rendered(after.rows.map((row) => ({ ...row, path: live(row) ?? row.path })), "member", after.version);
  assert.ok(member.notes.some((note) => note.path === "archive/projects/pack/secret/hidden.md" && note.visibility === "private"));
});

test("a folder holding only a hidden folder with a visible note merges into the archive folder and counts it", async () => {
  const { store, mirror } = objectStore();
  const N1 = "0190aaaa-0000-7000-8000-0000000000e1";
  store.rows.put([
    { id: "row-solo", path: "projects/solo", kind: "folder", at: 1 },
    { id: "row-solo-secret", path: "projects/solo/secret", kind: "folder", at: 1 },
    { id: "row-solo-n", noteId: N1, path: "projects/solo/secret/n.md", kind: "file", storageKey: "notes/sn.md", etag: "e-sn", at: 1 },
    { id: "row-arch-solo", path: "archive/projects/solo", kind: "folder", at: 1 },
  ]);
  const set = setOf(5, [
    ...SET_ROWS,
    { token: "row-solo-secret", kind: "folder", path: "projects/solo/secret", base: "private", grantees: [] },
    { token: N1, kind: "file", path: "projects/solo/secret/n.md", base: "team", grantees: [] },
  ]);
  await push(store, set);
  mirror.pending(50);

  const answer = await (await callMove(store, {
    from: "projects/solo",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.to, "archive/projects/solo");
  assert.equal(answer.count, 1);
  assert.deepEqual(answer.files, [{ from: "projects/solo/secret/n.md", to: "archive/projects/solo/secret/n.md" }]);
  assert.equal(pathOf(store, "row-solo-n"), "archive/projects/solo/secret/n.md");
  assert.equal(store.rows.byPath("archive/projects/solo (2)"), null);
});

test("a top-level hidden destination displacement is carried, forwarded by the gateway, and never committed on a refusal", async () => {
  const { store, mirror } = objectStore();
  const set = setOf(5, [
    ...SET_ROWS,
    { token: TAKEN, kind: "file", path: "archive/projects/pack/a.md", base: "private", grantees: [] },
  ]);
  await push(store, set);
  mirror.pending(50);

  const answer = await (await callMove(store, {
    from: "projects/pack/a.md",
    archive: { root: "archive", roots: ["archive"] },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-pack-visible"), "archive/projects/pack/a.md");
  assert.equal(pathOf(store, "row-arch-taken"), "archive/projects/pack/a (2).md");
  assert.deepEqual(answer.carriedMoves, [{ from: "archive/projects/pack/a.md", to: "archive/projects/pack/a (2).md", kind: "note" }]);
});

test("a refused archive after a top-level hidden displacement rolls the displacement back and queues no mirror change", async () => {
  const { store, mirror } = objectStore();
  const set = setOf(5, [
    ...SET_ROWS,
    { token: "row-arch-projects", kind: "folder", path: "archive/projects", base: "private", grantees: [] },
  ]);
  await push(store, set);
  mirror.pending(50);

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
  })).json();

  assert.deepEqual(answer, { ok: false, code: "HIDDEN_DESTINATION" });
  assert.equal(pathOf(store, "row-arch-pack"), "archive/projects/pack");
  assert.equal(store.rows.byPath("archive/projects/pack (2)"), null);
  assert.equal(mirror.pending(50).length, 0);
});

test("a top-level hidden displacement refuses NOT_READY without writing when the access set is not ready", async () => {
  const { store, mirror } = objectStore();
  const set = setOf(5, [
    ...SET_ROWS,
    { token: "row-arch-projects", kind: "folder", path: "archive/projects", base: "private", grantees: [] },
  ], { moving: 1 });
  await push(store, set);
  mirror.pending(50);

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
  })).json();

  assert.deepEqual(answer, { ok: false, code: "NOT_READY" });
  assert.equal(pathOf(store, "row-arch-pack"), "archive/projects/pack");
  assert.equal(store.rows.byPath("archive/projects/pack (2)"), null);
  assert.equal(mirror.pending(50).length, 0);
});

test("a hidden destination folder holding a visible note is split: hidden rows aside and the visible note stays at its path", async () => {
  const { store } = objectStore();
  const HIDDEN_SUB = "0190aaaa-0000-7000-8000-0000000000f2";
  const VISIBLE_SUB = "0190aaaa-0000-7000-8000-0000000000f3";
  const N0 = "0190aaaa-0000-7000-8000-0000000000f1";
  store.rows.put([
    { id: "row-src", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-sub", path: "projects/pack/sub", kind: "folder", at: 1 },
    { id: "row-src-n0", noteId: N0, path: "projects/pack/sub/n0.md", kind: "file", storageKey: "notes/n0.md", etag: "e-n0", at: 1 },
    { id: "row-arch-src", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-sub", path: "archive/projects/pack/sub", kind: "folder", at: 1 },
    { id: "row-arch-hidden", noteId: HIDDEN_SUB, path: "archive/projects/pack/sub/h.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
    { id: "row-arch-visible", noteId: VISIBLE_SUB, path: "archive/projects/pack/sub/v.md", kind: "file", storageKey: "notes/v.md", etag: "e-v", at: 1 },
  ]);
  const set = setOf(5, [
    ...SET_ROWS,
    { token: "row-arch-sub", kind: "folder", path: "archive/projects/pack/sub", base: "private", grantees: [] },
    { token: VISIBLE_SUB, kind: "file", path: "archive/projects/pack/sub/v.md", base: "team", grantees: [] },
  ]);
  await push(store, set);

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.ok(answer.files.some((file) => file.from === "projects/pack/sub/n0.md" && file.to === "archive/projects/pack/sub/n0.md"));
  assert.equal(pathOf(store, "row-src-n0"), "archive/projects/pack/sub/n0.md");
  assert.equal(pathOf(store, "row-arch-visible"), "archive/projects/pack/sub/v.md");
  assert.equal(pathOf(store, "row-arch-sub"), "archive/projects/pack/sub (2)");
  assert.equal(pathOf(store, "row-arch-hidden"), "archive/projects/pack/sub (2)/h.md");
  // The restored visible note's move is carried for forwarding, so its old links stay on the visible path.
  assert.ok(answer.carriedMoves.some((move) => move.from === "archive/projects/pack/sub (2)/v.md" && move.to === "archive/projects/pack/sub/v.md"));
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/pack/sub/v.md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/sub/n0.md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/sub (2)/h.md", rules.rules, rules.overrides), "private");
});

test("a carried hidden row keeps its inherited private access after its ancestor was renamed and its access record path is stale", async () => {
  const { store, mirror } = objectStore();
  const VIS = "0190aaaa-0000-7000-8000-0000000000e5";
  const HID = "0190aaaa-0000-7000-8000-0000000000e6";
  store.rows.put([
    { id: "row-src", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-pack-secret", path: "projects/pack/secret", kind: "folder", at: 1 },
    { id: "row-secret-vis", noteId: VIS, path: "projects/pack/secret/vis.md", kind: "file", storageKey: "notes/vis.md", etag: "e-v", at: 1 },
    { id: "row-secret-hidden", noteId: HID, path: "projects/pack/secret/hidden.md", kind: "file", storageKey: "notes/hid.md", etag: "e-h", at: 1 },
    { id: "row-arch-src", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-secret", path: "archive/projects/pack/secret2", kind: "folder", at: 1 },
  ]);
  const set = setOf(5, [
    ...SET_ROWS,
    { token: "row-pack-secret", kind: "folder", path: "projects/pack/secret", base: "private", grantees: [] },
    { token: VIS, kind: "file", path: "projects/pack/secret/vis.md", base: "team", grantees: [] },
  ]);
  await push(store, set);
  mirror.pending(50);

  // Rename the hidden ancestor in the object: rows move, the stored ws_access.path stays stale.
  const renamed = await (await callMove(store, { from: "projects/pack/secret", to: "projects/pack/secret2", ...OWNER })).json();
  assert.equal(renamed.ok, true, JSON.stringify(renamed));
  assert.equal(pathOf(store, "row-pack-secret"), "projects/pack/secret2");
  assert.equal(store.access.set().rows.find((row) => row.token === "row-pack-secret").path, "projects/pack/secret");
  mirror.pending(50);

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-secret-hidden"), "archive/projects/pack/secret2/hidden.md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const member = rendered(after.rows.map((row) => ({ ...row, path: live(row) ?? row.path })), "member", after.version);
  assert.ok(member.notes.some((note) => note.path === "archive/projects/pack/secret2/hidden.md" && note.visibility === "private"));
  // The mirror is told to pin the carried row so Convex readers keep it private too.
  const pins = queued(mirror).filter((change) => change.op === "narrowBases").flatMap((change) => change.record.rows);
  assert.ok(pins.some((pin) => pin.rowId === "row-secret-hidden" && pin.base === "private"));
});


test("a hidden case-folded note at the archive destination is displaced aside and the visible note lands plain", async () => {
  const { store } = objectStore();
  const HIDDEN_TWIN = "0190aaaa-0000-7000-8000-0000000001a2";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-projects-a", noteId: VISIBLE, path: "projects/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-hidden", noteId: HIDDEN_TWIN, path: "archive/projects/A.md", kind: "file", storageKey: "notes/A.md", etag: "e-A", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: HIDDEN_TWIN, kind: "file", path: "archive/projects/A.md", base: "private", grantees: [] },
  ]);
  await push(store, set);

  const answer = await (await callMove(store, {
    from: "projects/a.md",
    archive: { root: "archive", roots: ["archive"] },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-projects-a"), "archive/projects/a.md");
  assert.equal(pathOf(store, "row-arch-hidden"), "archive/projects/A (2).md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/a.md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/A (2).md", rules.rules, rules.overrides), "private");
});

test("a seen-empty source folder on a split hidden destination lands at the clean numbered name and carries the restore move", async () => {
  const { store } = objectStore([]);
  const HIDDEN_DEST = "0190aaaa-0000-7000-8000-0000000001b1";
  const HIDDEN_SRC = "0190aaaa-0000-7000-8000-0000000001b2";
  const VISIBLE_SUB = "0190aaaa-0000-7000-8000-0000000001b3";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-sub", path: "projects/pack/sub", kind: "folder", at: 1 },
    { id: "row-src-hidden", noteId: HIDDEN_SRC, path: "projects/pack/sub/h.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-src", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-sub", noteId: HIDDEN_DEST, path: "archive/projects/pack/sub", kind: "folder", at: 1 },
    { id: "row-arch-visible", noteId: VISIBLE_SUB, path: "archive/projects/pack/sub/v.md", kind: "file", storageKey: "notes/v.md", etag: "e-v", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: HIDDEN_DEST, kind: "folder", path: "archive/projects/pack/sub", base: "private", grantees: [] },
    { token: VISIBLE_SUB, kind: "file", path: "archive/projects/pack/sub/v.md", base: "team", grantees: [] },
    { token: HIDDEN_SRC, kind: "file", path: "projects/pack/sub/h.md", base: "private", grantees: [] },
  ]);
  await push(store, set);

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-src-sub"), "archive/projects/pack/sub (2)");
  assert.equal(pathOf(store, "row-src-hidden"), "archive/projects/pack/sub (2)/h.md");
  assert.equal(pathOf(store, "row-arch-visible"), "archive/projects/pack/sub/v.md");
  assert.ok(answer.carriedMoves.some((move) => move.from === "archive/projects/pack/sub (3)/v.md" && move.to === "archive/projects/pack/sub/v.md"));
});


test("a hidden case-folded destination folder holding visible content is not displaced whole", async () => {
  const { store } = objectStore([]);
  const HIDDEN_FOLDER = "0190aaaa-0000-7000-8000-0000000002a1";
  const VISIBLE_NOTE = "0190aaaa-0000-7000-8000-0000000002a2";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-x", noteId: VISIBLE, path: "projects/pack/x.md", kind: "file", storageKey: "notes/x.md", etag: "e-x", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-hidden", noteId: HIDDEN_FOLDER, path: "archive/projects/Pack", kind: "folder", at: 1 },
    { id: "row-arch-visible", noteId: VISIBLE_NOTE, path: "archive/projects/Pack/v.md", kind: "file", storageKey: "notes/v.md", etag: "e-v", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: HIDDEN_FOLDER, kind: "folder", path: "archive/projects/Pack", base: "private", grantees: [] },
    { token: VISIBLE_NOTE, kind: "file", path: "archive/projects/Pack/v.md", base: "team", grantees: [] },
  ]);
  await push(store, set);

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  // The hidden destination folder holding visible content is a visible name sibling; the archive numbers past it as
  // it does for a visible one and leaves that folder whole.
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.to, "archive/projects/pack (2)");
  assert.equal(pathOf(store, "row-src"), "archive/projects/pack (2)");
  assert.equal(pathOf(store, "row-src-x"), "archive/projects/pack (2)/x.md");
  assert.equal(pathOf(store, "row-arch-hidden"), "archive/projects/Pack");
  assert.equal(pathOf(store, "row-arch-visible"), "archive/projects/Pack/v.md");
});

test("a hidden row at the clean numbered archive target moves aside so the visible arrival lands there", async () => {
  const { store } = objectStore([]);
  const HIDDEN_NOTE = "0190aaaa-0000-7000-8000-0000000002b2";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-a", noteId: VISIBLE, path: "projects/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-a", noteId: TAKEN, path: "archive/projects/a.md", kind: "file", storageKey: "notes/taken.md", etag: "e-t", at: 1 },
    { id: "row-arch-hidden", noteId: HIDDEN_NOTE, path: "archive/projects/a (2).md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: TAKEN, kind: "file", path: "archive/projects/a.md", base: "team", grantees: [] },
    { token: HIDDEN_NOTE, kind: "file", path: "archive/projects/a (2).md", base: "private", grantees: [] },
  ]);
  await push(store, set);

  const answer = await (await callMove(store, {
    from: "projects/a.md",
    archive: { root: "archive", roots: ["archive"] },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-src-a"), "archive/projects/a (2).md");
  assert.equal(pathOf(store, "row-arch-hidden"), "archive/projects/a (2) (2).md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/a (2).md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/a (2) (2).md", rules.rules, rules.overrides), "private");
});
