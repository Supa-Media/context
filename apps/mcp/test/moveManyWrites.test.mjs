// `ws.write.moveMany` (src/workspaceStore/moveManyWrites.js) over a real object store through `serveWorkspaceStore`:
// a list of moves and archives made in one transaction, all or nothing (SUPA-220). Proves: thirty folders archive in
// one call, every row at its new name, one tree change queued per item in order and one soon-flush; a refused item
// (TAKEN, CHANGED, a source a team caller cannot see, an OWN_FOLDER) rolls back every item before it and answers that item's
// own code with its index, queuing nothing; a team caller never moves or learns of a private folder through a batch;
// duplicate or nested sources, an empty list, too many items and a hidden move are 422s.
// Sabotage, confirmed to fail here: `throw new WriteBatchStopped` in moveManyWrites.js replaced by `continue` (the
// rollback tests fail: earlier items stay moved and their changes stay queued, 2026-12-13).
import { test } from "node:test";
import assert from "node:assert/strict";

import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { MOVE_MANY_LIMIT } from "../src/workspaceStore/moveManyWrites.js";
import { MERGE_MOVES } from "../src/workspaceStore/moveWrites.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { durableSqlite } from "./durableSqlite.mjs";

// Fake identifiers only.
const WS = "ws_one";
const OWNER = { scope: "private" };
const TEAM = { scope: "team" };
const PROJECTS = 30;

const byKey = (key) => (a, b) => (a[key] < b[key] ? -1 : a[key] > b[key] ? 1 : 0);
const folderId = (n) => `row-p${n}`;
const noteId = (n) => `0190aaaa-0000-7000-8000-${String(n).padStart(12, "0")}`;

/** `projects/` with thirty project folders, a note in each; a private `projects/secret/`; an `archive/` doing the Archive's job. */
const ROWS = [
  { id: "row-projects", path: "projects", kind: "folder", at: 1 },
  { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
  { id: "row-secret", path: "projects/secret", kind: "folder", at: 1 },
  { id: "row-secret-note", noteId: noteId(900), path: "projects/secret/memo.md", kind: "file", storageKey: "notes/memo.md", etag: "e-memo", at: 1 },
  { id: "row-inbox", path: "inbox", kind: "folder", at: 1 },
  { id: "row-inbox-email", path: "inbox/email", kind: "folder", at: 1 },
  { id: "row-taken", path: "archive/projects/p3", kind: "folder", at: 1 },
  ...Array.from({ length: PROJECTS }, (_, n) => [
    { id: folderId(n), path: `projects/p${n}`, kind: "folder", at: 1 },
    { id: `row-n${n}`, noteId: noteId(n), path: `projects/p${n}/about.md`, kind: "file", storageKey: `notes/${n}.md`, etag: `e-${n}`, at: 1 },
  ]).flat(),
];

const SET_ROWS = [
  { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
  { token: "row-secret", kind: "folder", path: "projects/secret", base: "private", grantees: [] },
  { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
  { token: "row-inbox", kind: "folder", path: "inbox", base: "team", grantees: [] },
];

function objectStore() {
  const { sql, transact } = durableSqlite();
  const rows = workspaceRows(sql);
  rows.pinWorkspace(WS);
  rows.put(ROWS);
  const counts = { soon: 0 };
  const store = {
    sql,
    rows,
    access: workspaceAccess(sql),
    mirror: mirrorOutbox(sql),
    transact,
    objects: texObjects(sql),
    flushMirror: async () => ({ done: true }),
    mirrorSoon: () => {
      counts.soon += 1;
    },
  };
  return { store, counts };
}

const toAccessRow = (row) => ({ path: row.path, noteId: row.token, kind: row.kind, grantees: row.grantees, ...(row.base ? { base: row.base } : {}) });

function rendered(rows, audience, accessVersion) {
  const { rules, overrides } = renderAccess(withChatSeal(rows.map(toAccessRow)), audience);
  return {
    accessVersion,
    folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })).sort(byKey("prefix")),
    notes: [...overrides].map(([path, visibility]) => ({ path, visibility })).sort(byKey("path")),
  };
}

async function call(store, op, fields) {
  const request = new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) },
    body: JSON.stringify({ workspaceId: WS, ...fields }),
  });
  return serveWorkspaceStore(store, request);
}

async function ready() {
  const object = objectStore();
  const set = { version: 5, rows: SET_ROWS, pending: [], accounts: false, sealsChats: false, moving: 0 };
  const rules = { member: rendered(SET_ROWS, "member", 5), guest: rendered(SET_ROWS, "guest", 5) };
  const pushed = await call(object.store, "ws.apply", { rows: [], removed: [], at: 1, rules, access: set });
  assert.equal(pushed.status, 200);
  object.counts.soon = 0;
  return object;
}

const moveMany = (store, fields) => call(store, "ws.write.moveMany", fields);
const pathOf = (store, id) => store.rows.get([id])[0].path;
const queued = (store) => store.mirror.pending(200).map((entry) => entry.change);
const archiveAll = (count) => Array.from({ length: count }, (_, n) => ({ from: `projects/p${n}`, to: `archive/projects/p${n}-done` }));

test("thirty project folders archive in one call: every folder and note at its new name, one tree change each, one soon-flush", async () => {
  const { store, counts } = await ready();
  const response = await moveMany(store, { moves: archiveAll(PROJECTS), ...OWNER });
  assert.equal(response.status, 200);
  const answer = await response.json();
  assert.equal(answer.ok, true);
  assert.equal(answer.moved, PROJECTS);
  assert.equal(answer.moves.length, PROJECTS);
  assert.deepEqual(answer.moves[7].files, [{ from: "projects/p7/about.md", to: "archive/projects/p7-done/about.md" }]);
  for (let n = 0; n < PROJECTS; n += 1) {
    assert.equal(pathOf(store, folderId(n)), `archive/projects/p${n}-done`);
    assert.equal(pathOf(store, `row-n${n}`), `archive/projects/p${n}-done/about.md`);
  }
  const changes = queued(store).filter((change) => change.op === "tree");
  assert.equal(changes.length, PROJECTS);
  assert.deepEqual(changes.map((change) => change.record.moves[0].from), archiveAll(PROJECTS).map((move) => move.from));
  assert.equal(counts.soon, 1, "one soon-flush for the whole batch");
});

test("archive items: the object names each destination, as ws.write.move's archive does", async () => {
  const { store } = await ready();
  const archive = { root: "archive", roots: [] };
  const answer = await (await moveMany(store, { moves: [{ from: "projects/p1", archive }, { from: "projects/p2", archive }], ...OWNER })).json();
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.moves.map((move) => move.to), ["archive/projects/p1", "archive/projects/p2"]);
});

test("a taken destination part way rolls back every earlier move and answers TAKEN with its index; nothing is queued", async () => {
  const { store, counts } = await ready();
  const moves = Array.from({ length: 5 }, (_, n) => ({ from: `projects/p${n}`, to: `archive/projects/p${n}` }));
  const response = await moveMany(store, { moves, ...OWNER });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: false, code: "TAKEN", index: 3, moved: 0 });
  for (let n = 0; n < 5; n += 1) assert.equal(pathOf(store, folderId(n)), `projects/p${n}`);
  assert.equal(queued(store).length, 0);
  assert.equal(counts.soon, 0);
});

test("a stale etag on the last item rolls the whole batch back: CHANGED with its index", async () => {
  const { store } = await ready();
  const moves = [
    { from: "projects/p0/about.md", to: "projects/p1/zero.md", expectedEtag: "e-0" },
    { from: "projects/p2/about.md", to: "projects/p1/two.md", expectedEtag: "stale" },
  ];
  const answer = await (await moveMany(store, { moves, ...OWNER })).json();
  assert.equal(answer.ok, false);
  assert.equal(answer.code, "CHANGED");
  assert.equal(answer.index, 1);
  assert.equal(pathOf(store, "row-n0"), "projects/p0/about.md");
  assert.equal(queued(store).length, 0);
});

test("a team caller never moves a private folder through a batch, and learns nothing of it: NOT_FOUND, nothing moved", async () => {
  const { store } = await ready();
  const moves = [{ from: "projects/p0", to: "projects/q0" }, { from: "projects/secret", to: "projects/open" }];
  const answer = await (await moveMany(store, { moves, ...TEAM })).json();
  assert.deepEqual(answer, { ok: false, code: "NOT_FOUND", index: 1, moved: 0 });
  assert.equal(pathOf(store, "row-secret"), "projects/secret");
  assert.equal(pathOf(store, folderId(0)), "projects/p0");
  assert.equal(queued(store).length, 0);
});

test("an item refused by name (one of the Inbox's own folders) answers OWN_FOLDER with its words for the batch, nothing moved", async () => {
  const { store } = await ready();
  const answer = await (await moveMany(store, { moves: [{ from: "projects/p0", to: "projects/q0" }, { from: "inbox/email", to: "projects/email" }], ...OWNER })).json();
  assert.equal(answer.code, "OWN_FOLDER");
  assert.match(answer.said, /one of the Inbox's own folders/);
  assert.deepEqual([answer.ok, answer.index, answer.moved], [false, 1, 0]);
  assert.equal(pathOf(store, folderId(0)), "projects/p0");
  assert.equal(queued(store).length, 0);
});

test("a batch that is not one: duplicate or nested sources, empty, over the limit, a hidden move, no scope: 422 and nothing moved", async () => {
  const { store } = await ready();
  const bodies = [
    { moves: [{ from: "projects/p0", to: "projects/a" }, { from: "projects/p0", to: "projects/b" }], ...OWNER },
    { moves: [{ from: "projects/p0", to: "projects/a" }, { from: "projects/p0/about.md", to: "projects/b.md" }], ...OWNER },
    { moves: [], ...OWNER },
    { moves: Array.from({ length: MOVE_MANY_LIMIT + 1 }, (_, n) => ({ from: `x${n}.md`, to: `y${n}.md` })), ...OWNER },
    { moves: [{ from: "projects/p0/about.md", to: ".context/old-copies/a.md", trash: true }], ...OWNER },
    { moves: [{ from: "projects/p0", to: "projects/a" }] },
  ];
  for (const body of bodies) assert.equal((await moveMany(store, body)).status, 422);
  assert.equal(pathOf(store, folderId(0)), "projects/p0");
  assert.equal(queued(store).length, 0);
});

/* -- `archive.merge`: a folder archived where Archive already holds one, the app's archive (2026-12-30) ------------- */

const merge = (store, caller = { ...OWNER, userId: "user_1" }) => call(store, "ws.write.move", { from: "projects/p3", archive: { root: null, roots: [], merge: true }, ...caller }).then((response) => response.json());

test("a folder merged into its place in Archive: each move answered, a tree change for each, and the emptied folder gone", async () => {
  const { store } = await ready();
  store.rows.put([{ id: "row-held", noteId: noteId(901), path: "archive/projects/p3/about.md", kind: "file", storageKey: "notes/held.md", etag: "e-held", at: 2 }]);
  const answer = await merge(store);
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.to, "archive/projects/p3");
  assert.deepEqual(answer.moves, [{ from: "projects/p3/about.md", to: "archive/projects/p3/about (2).md", kind: "note" }]);
  assert.equal(pathOf(store, "row-n3"), "archive/projects/p3/about (2).md");
  assert.equal(store.rows.get([folderId(3)]).some((row) => row.path === "projects/p3" && row.gone !== true), false);
  assert.equal(queued(store).filter((change) => change.op === "tree").length, 1);
});

test("a merge is one audit line, the archive of the folder, whatever moves it took", async () => {
  const { store } = await ready();
  store.rows.put([1, 2].map((n) => ({ id: `row-x${n}`, noteId: noteId(2000 + n), path: `projects/p3/x${n}.md`, kind: "file", storageKey: `notes/x${n}.md`, etag: `e-x${n}`, at: 2 })));
  assert.equal((await merge(store)).ok, true);
  const audits = queued(store).filter((change) => change.op === "tree").map((change) => change.record.audit);
  assert.deepEqual(audits, [{ actorUserId: "user_1", action: "move", files: 3, archived: { from: "projects/p3", to: "archive/projects/p3" } }, undefined, undefined]);
});

for (const [where, hidden] of [["it holds", "projects/p3/hush"], ["its place in Archive holds", "archive/projects/p3/hush"]]) {
  test(`a folder held back from the caller, which ${where}, is never named: the whole folder goes, numbered`, async () => {
    const { store } = await ready();
    store.rows.put([
      { id: "row-hush", path: hidden, kind: "folder", at: 2 },
      ...(hidden.startsWith("archive") ? [
        { id: "row-own", path: "projects/p3/hush", kind: "folder", at: 2 },
        { id: "row-own-note", noteId: noteId(950), path: "projects/p3/hush/a.md", kind: "file", storageKey: "notes/own.md", etag: "e-own", at: 2 },
      ] : []),
    ]);
    const set = [...SET_ROWS, { token: "row-hush", kind: "folder", path: hidden, base: "private", grantees: [] }];
    const rules = { member: rendered(set, "member", 6), guest: rendered(set, "guest", 6) };
    await call(store, "ws.apply", { rows: [], removed: [], at: 2, rules, access: { version: 6, rows: set, pending: [], accounts: false, sealsChats: false, moving: 0 } });
    const answer = await merge(store, TEAM);
    assert.equal(answer.ok, true, JSON.stringify(answer));
    assert.equal(answer.to, "archive/projects/p3 (2)");
    assert.equal(answer.moves, undefined);
  });
}

test("a merge too big for one transaction goes whole, numbered", async () => {
  const { store } = await ready();
  store.rows.put(Array.from({ length: MERGE_MOVES }, (_, n) => ({ id: `row-x${n}`, noteId: noteId(2000 + n), path: `projects/p3/x${n}.md`, kind: "file", storageKey: `notes/x${n}.md`, etag: `e-x${n}`, at: 2 })));
  store.rows.put([{ id: "row-held", noteId: noteId(901), path: "archive/projects/p3/about.md", kind: "file", storageKey: "notes/held.md", etag: "e-held", at: 2 }]);
  assert.equal((await merge(store)).to, "archive/projects/p3 (2)");
  assert.equal(pathOf(store, "row-n3"), "archive/projects/p3 (2)/about.md");
});

test("a note held back from the caller in the place Archive has is never met by name: the whole folder goes, numbered", async () => {
  for (const name of ["about.md", "other.md"]) {
    const { store } = await ready();
    const path = `archive/projects/p3/${name}`;
    store.rows.put([{ id: "row-hush", noteId: noteId(960), path, kind: "file", storageKey: "notes/hush.md", etag: "e-hush", at: 2 }]);
    const set = [...SET_ROWS, { token: noteId(960), kind: "file", path, base: "private", grantees: [] }];
    const rules = { member: rendered(set, "member", 6), guest: rendered(set, "guest", 6) };
    await call(store, "ws.apply", { rows: [], removed: [], at: 2, rules, access: { version: 6, rows: set, pending: [], accounts: false, sealsChats: false, moving: 0 } });
    const answer = await merge(store, TEAM);
    // The same whether or not the names meet, so the answer never says which name is taken.
    assert.deepEqual([answer.ok, answer.to], [true, "archive/projects/p3 (2)"], JSON.stringify(answer));
  }
});

test("without `merge`, a folder whose place in Archive is taken still arrives numbered", async () => {
  const { store } = await ready();
  const answer = await (await call(store, "ws.write.move", { from: "projects/p3", archive: { root: null, roots: [] }, ...OWNER })).json();
  assert.equal(answer.to, "archive/projects/p3 (2)");
});
