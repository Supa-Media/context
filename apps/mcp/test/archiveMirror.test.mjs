// Archive keeps the shape of the workspace (`packages/shared/src/archiveMirror.cjs`):
// where an archived path lands, what Restore puts back, the numbered name a clash
// takes, and which built-in folders' twins an archived path sits in.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { texObjects } from "../src/texStore/objects.js";
import { workspaceRows } from "../src/workspaceStore/rows.js";
import { workspaceAccess } from "../src/workspaceStore/accessRows.js";
import { mirrorOutbox } from "../src/workspaceStore/mirrorOutbox.js";
import { serveWorkspaceStore } from "../src/workspaceStore/serve.js";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { effectiveVisibility } from "../src/privacy/engine.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { durableSqlite } from "./durableSqlite.mjs";

const require = createRequire(import.meta.url);
const { archiveDestination, restoreTarget, numberedName, firstFreePath, twinsAlong, isArchiveStamp } = require(
  "../../../packages/shared/src/archiveMirror.cjs",
);
const { folderJobs } = require("../../../packages/shared/src/folderRoles.cjs");

test("archiving keeps the path: a project lands beside the others in Archive's Projects", () => {
  assert.equal(archiveDestination("5-archive", "1-projects/context-ci-cd"), "5-archive/1-projects/context-ci-cd");
  assert.equal(archiveDestination("Archive/", "/Work/Projects/launch/"), "Archive/Work/Projects/launch");
});

test("restore takes the archive's name off, and a date folder's too", () => {
  assert.equal(restoreTarget("Archive", "Archive/Work/Projects/launch"), "Work/Projects/launch");
  assert.equal(restoreTarget("9-archive", "9-archive/2026-10-15T22-16-49-545Z/1-projects/a.md"), "1-projects/a.md");
  assert.equal(restoreTarget("9-archive", "9-archive/2026-10-15T22-16-49-545Z-3/1-projects/a.md"), "1-projects/a.md");
  // Nothing to put back: not in the archive, the archive itself, or a date folder alone.
  assert.equal(restoreTarget("Archive", "Projects/a.md"), null);
  assert.equal(restoreTarget("Archive", "Archive"), null);
  assert.equal(restoreTarget("Archive", "Archived/a.md"), null);
  assert.equal(restoreTarget("Archive", "Archive/2026-10-15T22-16-49-545Z"), null);
  assert.equal(restoreTarget(null, "Archive/a.md"), null);
  // A folder that only looks like a date is still a name.
  assert.equal(restoreTarget("Archive", "Archive/2026-10-15/a.md"), "2026-10-15/a.md");
});

test("a taken name arrives numbered, the extension kept", async () => {
  assert.equal(numberedName("notes.md", 2), "notes (2).md");
  assert.equal(numberedName("launch", 3), "launch (3)");
  assert.equal(numberedName(".hidden", 2), ".hidden (2)");
  const taken = new Set(["A/notes.md", "A/notes (2).md"]);
  assert.equal(await firstFreePath("A/notes.md", (p) => taken.has(p)), "A/notes (3).md");
  assert.equal(await firstFreePath("A/free.md", (p) => taken.has(p)), "A/free.md");
  assert.equal(await firstFreePath("A/notes.md", () => true, 5), null);
});

test("an archived path sits in the twin of each built-in folder it came from, outermost first", () => {
  const jobs = folderJobs([
    { path: "Inbox", name: "Inbox", top: true, role: "inbox" },
    { path: "Work", name: "Work", top: true },
    { path: "Work/Projects", name: "Projects", top: false, role: "projects" },
    { path: "Areas", name: "Areas", top: true, role: "areas" },
    { path: "Areas/tex", name: "tex", top: false, role: "tex" },
    { path: "Archive", name: "Archive", top: true, role: "archive" },
  ]);
  assert.deepEqual(twinsAlong(jobs, "Archive", "Archive/Work/Projects/launch/plan.md"), [
    { path: "Archive/Work/Projects", role: "projects" },
  ]);
  assert.deepEqual(twinsAlong(jobs, "Archive", "Archive/Areas/tex/old.md"), [
    { path: "Archive/Areas", role: "areas" },
    { path: "Archive/Areas/tex", role: "tex" },
  ]);
  // A folder of the person's own, or a name that only starts the same, has no twin.
  assert.deepEqual(twinsAlong(jobs, "Archive", "Archive/Work/notes.md"), []);
  assert.deepEqual(twinsAlong(jobs, "Archive", "Archive/Inboxes/a.md"), []);
  assert.deepEqual(twinsAlong(jobs, "Archive", "Work/Projects/a.md"), []);
});

test("the stamp is exactly what archiving used to write", () => {
  assert.equal(isArchiveStamp(new Date(0).toISOString().replace(/[:.]/g, "-")), true);
  assert.equal(isArchiveStamp("1-projects"), false);
});

test("archiving onto a name already in Archive merges into it, and a taken note arrives numbered", async () => {
  const { mergeInto } = require("../../../packages/shared/src/archiveMirror.cjs");
  // A tree as paths: folders end in "/".
  const tree = new Set([
    "P/launch/", "P/launch/notes.md", "P/launch/plan.md", "P/launch/runs/", "P/launch/runs/a.md",
    "A/P/launch/", "A/P/launch/notes.md", "A/P/launch/runs/", "A/P/launch/runs/b.md",
  ]);
  const kindAt = async (path) => (tree.has(`${path}/`) ? "folder" : tree.has(path) ? "file" : null);
  const children = async (folder) =>
    [...tree].filter((p) => p.startsWith(`${folder}/`) && !p.slice(folder.length + 1).replace(/\/$/, "").includes("/"))
      .map((p) => p.slice(folder.length + 1).replace(/\/$/, "")).filter((name) => name !== "").sort();
  const move = async (from, to) => {
    for (const p of [...tree]) {
      if (p === from || p === `${from}/` || p.startsWith(`${from}/`)) {
        tree.delete(p);
        tree.add(`${to}${p.slice(from.length)}`);
      }
    }
  };
  const moved = await mergeInto("P/launch", "A/P/launch", { kindAt, children, move });
  // notes.md is taken, so the newer one is numbered; plan.md is free; runs is merged into, one note at a time.
  assert.deepEqual(moved, [
    { from: "P/launch/notes.md", to: "A/P/launch/notes (2).md" },
    { from: "P/launch/plan.md", to: "A/P/launch/plan.md" },
    { from: "P/launch/runs/a.md", to: "A/P/launch/runs/a.md" },
  ]);
  assert.ok(tree.has("A/P/launch/notes.md") && tree.has("A/P/launch/runs/b.md") && tree.has("A/P/launch/runs/a.md"));

  // A free name takes the whole folder in one move.
  const once = await mergeInto("P/other", "A/P/other", { kindAt: async (p) => (p === "P/other" ? "folder" : null), children, move: async () => {} });
  assert.deepEqual(once, [{ from: "P/other", to: "A/P/other" }]);
});

// Whole-folder object route tests (shown here to keep `test/unit.list` within its line budget).

const WS = "ws_one";
const TEAM = { scope: "team" };
const TAKEN = "0190aaaa-0000-7000-8000-0000000000b3";
const VISIBLE = "0190aaaa-0000-7000-8000-0000000000a1";

function objectStore(baseRows = []) {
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

function rendered(rows, audience, accessVersion) {
  const { rules, overrides } = renderAccess(withChatSeal(rows.map(toAccessRow)), audience);
  return {
    accessVersion,
    folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })).sort((a, b) => (a.prefix < b.prefix ? -1 : a.prefix > b.prefix ? 1 : 0)),
    notes: [...overrides].map(([path, visibility]) => ({ path, visibility })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
  };
}

async function push(store, set) {
  const member = rendered(set.rows, "member", set.version);
  const guest = rendered(set.rows, "guest", set.version);
  const request = new Request("https://ws.test/call", {
    method: "POST",
    headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op: "ws.apply" })) },
    body: JSON.stringify({ workspaceId: WS, rows: [], removed: [], at: 1, rules: { member, guest }, access: set }),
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

test("a hidden case-folded folder twin of the visible archive base name moves clear of the numbered arrival", async () => {
  const { store } = objectStore([]);
  const HIDDEN_FOLDER = "0190aaaa-0000-7000-8000-0000000003a1";
  const HIDDEN_CHILD = "0190aaaa-0000-7000-8000-0000000003a2";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-a", noteId: VISIBLE, path: "projects/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-taken", noteId: TAKEN, path: "archive/projects/a.md", kind: "file", storageKey: "notes/taken.md", etag: "e-t", at: 1 },
    { id: "row-arch-twin", noteId: HIDDEN_FOLDER, path: "archive/projects/A.md", kind: "folder", at: 1 },
    { id: "row-arch-twin-child", noteId: HIDDEN_CHILD, path: "archive/projects/A.md/h.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: VISIBLE, kind: "file", path: "projects/a.md", base: "team", grantees: [] },
    { token: TAKEN, kind: "file", path: "archive/projects/a.md", base: "team", grantees: [] },
    { token: HIDDEN_FOLDER, kind: "folder", path: "archive/projects/A.md", base: "private", grantees: [] },
    { token: HIDDEN_CHILD, kind: "file", path: "archive/projects/A.md/h.md", base: "private", grantees: [] },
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
  assert.equal(pathOf(store, "row-arch-taken"), "archive/projects/a.md");
  assert.equal(pathOf(store, "row-arch-twin"), "archive/projects/A (2) (2).md");
  assert.equal(pathOf(store, "row-arch-twin-child"), "archive/projects/A (2) (2).md/h.md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/a (2).md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/A (2) (2).md", rules.rules, rules.overrides), "private");
});

test("two hidden case-folded twins at the destination move aside to distinct non-folding numbered names", async () => {
  const { store, mirror } = objectStore([]);
  const HIDDEN_A = "0190aaaa-0000-7000-8000-0000000003b1";
  const HIDDEN_B = "0190aaaa-0000-7000-8000-0000000003b2";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-a", noteId: VISIBLE, path: "projects/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-a", noteId: HIDDEN_A, path: "archive/projects/A.md", kind: "file", storageKey: "notes/A.md", etag: "e-A", at: 1 },
    { id: "row-arch-b", noteId: HIDDEN_B, path: "archive/projects/A.MD", kind: "file", storageKey: "notes/A2.md", etag: "e-A2", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: VISIBLE, kind: "file", path: "projects/a.md", base: "team", grantees: [] },
    { token: HIDDEN_A, kind: "file", path: "archive/projects/A.md", base: "private", grantees: [] },
    { token: HIDDEN_B, kind: "file", path: "archive/projects/A.MD", base: "private", grantees: [] },
  ]);
  await push(store, set);
  mirror.pending(50);

  const answer = await (await callMove(store, {
    from: "projects/a.md",
    archive: { root: "archive", roots: ["archive"] },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-src-a"), "archive/projects/a.md");
  assert.equal(pathOf(store, "row-arch-a"), "archive/projects/A (3).md");
  assert.equal(pathOf(store, "row-arch-b"), "archive/projects/A (2).MD");
  assert.notEqual(pathOf(store, "row-arch-a").toLowerCase(), pathOf(store, "row-arch-b").toLowerCase());
});

test("a top-level hidden archive destination folder holding visible content is split so the visible source folder merges", async () => {
  const { store } = objectStore([]);
  const HIDDEN_DEST = "0190aaaa-0000-7000-8000-0000000003c1";
  const DEST_VISIBLE = "0190aaaa-0000-7000-8000-0000000003c2";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-n0", noteId: VISIBLE, path: "projects/pack/n0.md", kind: "file", storageKey: "notes/n0.md", etag: "e-n0", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-dest", noteId: HIDDEN_DEST, path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-visible", noteId: DEST_VISIBLE, path: "archive/projects/pack/v.md", kind: "file", storageKey: "notes/v.md", etag: "e-v", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: VISIBLE, kind: "file", path: "projects/pack/n0.md", base: "team", grantees: [] },
    { token: HIDDEN_DEST, kind: "folder", path: "archive/projects/pack", base: "private", grantees: [] },
    { token: DEST_VISIBLE, kind: "file", path: "archive/projects/pack/v.md", base: "team", grantees: [] },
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
  assert.equal(pathOf(store, "row-src-n0"), "archive/projects/pack/n0.md");
  assert.equal(pathOf(store, "row-arch-visible"), "archive/projects/pack/v.md");
  assert.equal(pathOf(store, "row-arch-dest"), "archive/projects/pack (2)");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/pack/n0.md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/v.md", rules.rules, rules.overrides), "team");
});

test("a hidden case-folded folder holding visible content at a numbered slot is numbered past rather than deferred", async () => {
  const { store } = objectStore([]);
  const HIDDEN_SLOT = "0190aaaa-0000-7000-8000-0000000003d1";
  const SLOT_VISIBLE = "0190aaaa-0000-7000-8000-0000000003d2";
  const HIDDEN_SRC = "0190aaaa-0000-7000-8000-0000000003d3";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src", path: "projects/pack/sub", kind: "folder", at: 1 },
    { id: "row-src-hidden", noteId: HIDDEN_SRC, path: "projects/pack/sub/h.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-sub", path: "archive/projects/pack/sub", kind: "folder", at: 1 },
    { id: "row-arch-slot", noteId: HIDDEN_SLOT, path: "archive/projects/pack/Sub (2)", kind: "folder", at: 1 },
    { id: "row-arch-slot-visible", noteId: SLOT_VISIBLE, path: "archive/projects/pack/Sub (2)/v.md", kind: "file", storageKey: "notes/v.md", etag: "e-v", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: "row-arch-sub", kind: "folder", path: "archive/projects/pack/sub", base: "team", grantees: [] },
    { token: HIDDEN_SLOT, kind: "folder", path: "archive/projects/pack/Sub (2)", base: "private", grantees: [] },
    { token: SLOT_VISIBLE, kind: "file", path: "archive/projects/pack/Sub (2)/v.md", base: "team", grantees: [] },
    { token: HIDDEN_SRC, kind: "file", path: "projects/pack/sub/h.md", base: "private", grantees: [] },
  ]);
  await push(store, set);

  const answer = await (await callMove(store, {
    from: "projects/pack/sub",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-src"), "archive/projects/pack/sub (3)");
  assert.equal(pathOf(store, "row-src-hidden"), "archive/projects/pack/sub (3)/h.md");
  assert.equal(pathOf(store, "row-arch-slot"), "archive/projects/pack/Sub (2)");
  assert.equal(pathOf(store, "row-arch-slot-visible"), "archive/projects/pack/Sub (2)/v.md");
});

test("a source folder holding visible content beside a visible case-folded destination folder is numbered past, as main does", async () => {
  for (const secretBase of ["private", "team"]) {
    const { store } = objectStore([]);
    const N0 = "0190aaaa-0000-7000-8000-0000000005a1";
    const M0 = "0190aaaa-0000-7000-8000-0000000005a2";
    store.rows.put([
      { id: "row-projects", path: "projects", kind: "folder", at: 1 },
      { id: "row-pack", path: "projects/pack", kind: "folder", at: 1 },
      { id: "row-secret", path: "projects/pack/secret", kind: "folder", at: 1 },
      { id: "row-n0", noteId: N0, path: "projects/pack/secret/n0.md", kind: "file", storageKey: "notes/n0.md", etag: "e-n0", at: 1 },
      { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
      { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
      { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
      { id: "row-arch-secret", path: "archive/projects/pack/Secret", kind: "folder", at: 1 },
      { id: "row-m0", noteId: M0, path: "archive/projects/pack/Secret/m0.md", kind: "file", storageKey: "notes/m0.md", etag: "e-m0", at: 1 },
    ]);
    const set = setOf(5, [
      { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
      { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
      { token: "row-secret", kind: "folder", path: "projects/pack/secret", base: secretBase, grantees: [] },
      { token: N0, kind: "file", path: "projects/pack/secret/n0.md", base: "team", grantees: [] },
      { token: "row-arch-secret", kind: "folder", path: "archive/projects/pack/Secret", base: "team", grantees: [] },
      { token: M0, kind: "file", path: "archive/projects/pack/Secret/m0.md", base: "team", grantees: [] },
    ]);
    await push(store, set);

    const answer = await (await callMove(store, {
      from: "projects/pack",
      archive: { root: "archive", roots: ["archive"], merge: true },
      ...TEAM,
      wholeFolder: true,
      userId: "user_1",
    })).json();

    assert.equal(answer.ok, true, `${secretBase}: ${JSON.stringify(answer)}`);
    assert.equal(pathOf(store, "row-secret"), "archive/projects/pack/secret (2)");
    assert.equal(pathOf(store, "row-n0"), "archive/projects/pack/secret (2)/n0.md");
    assert.equal(pathOf(store, "row-arch-secret"), "archive/projects/pack/Secret");
    assert.equal(pathOf(store, "row-m0"), "archive/projects/pack/Secret/m0.md");
    const after = store.access.set();
    const live = store.access.liveOf();
    const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
    assert.equal(effectiveVisibility("archive/projects/pack/secret (2)/n0.md", rules.rules, rules.overrides), "team");
    assert.equal(effectiveVisibility("archive/projects/pack/Secret/m0.md", rules.rules, rules.overrides), "team");
  }
});

test("a hidden destination folder holding visible content at the clean base name is numbered past for visible and hidden source folders", async () => {
  for (const secretBase of ["private", "team"]) {
    const { store } = objectStore([]);
    const N0 = "0190aaaa-0000-7000-8000-0000000005b1";
    const M0 = "0190aaaa-0000-7000-8000-0000000005b2";
    store.rows.put([
      { id: "row-projects", path: "projects", kind: "folder", at: 1 },
      { id: "row-pack", path: "projects/pack", kind: "folder", at: 1 },
      { id: "row-secret", path: "projects/pack/sub", kind: "folder", at: 1 },
      { id: "row-n0", noteId: N0, path: "projects/pack/sub/vis.md", kind: "file", storageKey: "notes/vis.md", etag: "e-vis", at: 1 },
      { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
      { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
      { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
      { id: "row-arch-secret", path: "archive/projects/pack/Sub", kind: "folder", at: 1 },
      { id: "row-m0", noteId: M0, path: "archive/projects/pack/Sub/v.md", kind: "file", storageKey: "notes/v.md", etag: "e-v", at: 1 },
    ]);
    const set = setOf(5, [
      { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
      { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
      { token: "row-secret", kind: "folder", path: "projects/pack/sub", base: secretBase, grantees: [] },
      { token: N0, kind: "file", path: "projects/pack/sub/vis.md", base: "team", grantees: [] },
      { token: "row-arch-secret", kind: "folder", path: "archive/projects/pack/Sub", base: "private", grantees: [] },
      { token: M0, kind: "file", path: "archive/projects/pack/Sub/v.md", base: "team", grantees: [] },
    ]);
    await push(store, set);

    const answer = await (await callMove(store, {
      from: "projects/pack",
      archive: { root: "archive", roots: ["archive"], merge: true },
      ...TEAM,
      wholeFolder: true,
      userId: "user_1",
    })).json();

    assert.equal(answer.ok, true, `${secretBase}: ${JSON.stringify(answer)}`);
    assert.equal(pathOf(store, "row-secret"), "archive/projects/pack/sub (2)");
    assert.equal(pathOf(store, "row-n0"), "archive/projects/pack/sub (2)/vis.md");
    assert.equal(pathOf(store, "row-arch-secret"), "archive/projects/pack/Sub");
    assert.equal(pathOf(store, "row-m0"), "archive/projects/pack/Sub/v.md");
    const after = store.access.set();
    const live = store.access.liveOf();
    const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
    assert.equal(effectiveVisibility("archive/projects/pack/sub (2)/vis.md", rules.rules, rules.overrides), "team");
    assert.equal(effectiveVisibility("archive/projects/pack/Sub/v.md", rules.rules, rules.overrides), "team");
  }
});

test("emptying an access-bearing folder retires it unless it is a kept split aside", async () => {
  const { store } = objectStore([]);
  const FOLDER_ACCESS = "0190aaaa-0000-7000-8000-0000000003e1";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-pack", noteId: FOLDER_ACCESS, path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-a", noteId: VISIBLE, path: "projects/pack/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: FOLDER_ACCESS, kind: "folder", path: "projects/pack", base: "team", grantees: [] },
    { token: VISIBLE, kind: "file", path: "projects/pack/a.md", base: "team", grantees: [] },
  ]);
  await push(store, set);

  const answer = await (await callMove(store, { from: "projects/pack/a.md", to: "projects/a.md", ...TEAM })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-src-a"), "projects/a.md");
  assert.equal(store.rows.byPath("projects/pack"), null);
});

test("a hidden case-folded merge child is displaced aside instead of deferring the whole merge", async () => {
  const { store } = objectStore([]);
  const HIDDEN_TWIN = "0190aaaa-0000-7000-8000-0000000003f1";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-a", noteId: VISIBLE, path: "projects/pack/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-twin", noteId: HIDDEN_TWIN, path: "archive/projects/pack/A.md", kind: "file", storageKey: "notes/A.md", etag: "e-A", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: VISIBLE, kind: "file", path: "projects/pack/a.md", base: "team", grantees: [] },
    { token: HIDDEN_TWIN, kind: "file", path: "archive/projects/pack/A.md", base: "private", grantees: [] },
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
  assert.equal(pathOf(store, "row-src-a"), "archive/projects/pack/a.md");
  assert.equal(pathOf(store, "row-arch-twin"), "archive/projects/pack/A (2).md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/pack/a.md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/A (2).md", rules.rules, rules.overrides), "private");
});

test("a hidden merge child moves aside to a numbered name clear of visible source children planned in the same merge", async () => {
  const { store } = objectStore([]);
  const HIDDEN_TWIN = "0190aaaa-0000-7000-8000-0000000004a1";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-a", noteId: VISIBLE, path: "projects/pack/Secret0.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-src-b", noteId: TAKEN, path: "projects/pack/Secret0 (2).md", kind: "file", storageKey: "notes/b.md", etag: "e-b", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-twin", noteId: HIDDEN_TWIN, path: "archive/projects/pack/secret0.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: VISIBLE, kind: "file", path: "projects/pack/Secret0.md", base: "team", grantees: [] },
    { token: TAKEN, kind: "file", path: "projects/pack/Secret0 (2).md", base: "team", grantees: [] },
    { token: HIDDEN_TWIN, kind: "file", path: "archive/projects/pack/secret0.md", base: "private", grantees: [] },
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
  assert.equal(pathOf(store, "row-src-a"), "archive/projects/pack/Secret0.md");
  assert.equal(pathOf(store, "row-src-b"), "archive/projects/pack/Secret0 (2).md");
  assert.equal(pathOf(store, "row-arch-twin"), "archive/projects/pack/secret0 (3).md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/pack/Secret0.md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/Secret0 (2).md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/secret0 (3).md", rules.rules, rules.overrides), "private");
});

test("a hidden case-folded note twin displaced at the archive base leaves its fold-mate private and the arrival team-visible", async () => {
  const { store } = objectStore([]);
  const HIDDEN_TWIN = "0190aaaa-0000-7000-8000-0000000004b1";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-a", noteId: VISIBLE, path: "projects/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-taken", noteId: TAKEN, path: "archive/projects/a.md", kind: "file", storageKey: "notes/taken.md", etag: "e-t", at: 1 },
    { id: "row-arch-twin", noteId: HIDDEN_TWIN, path: "archive/projects/A.md", kind: "file", storageKey: "notes/A.md", etag: "e-A", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: VISIBLE, kind: "file", path: "projects/a.md", base: "team", grantees: [] },
    { token: TAKEN, kind: "file", path: "archive/projects/a.md", base: "team", grantees: [] },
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
  assert.equal(pathOf(store, "row-src-a"), "archive/projects/a.md");
  const takenPath = pathOf(store, "row-arch-taken");
  const twinPath = pathOf(store, "row-arch-twin");
  assert.notEqual(takenPath.toLowerCase(), "archive/projects/a.md");
  assert.notEqual(twinPath.toLowerCase(), "archive/projects/a.md");
  assert.notEqual(takenPath.toLowerCase(), twinPath.toLowerCase());
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/a.md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility(takenPath, rules.rules, rules.overrides), "private");
  assert.equal(effectiveVisibility(twinPath, rules.rules, rules.overrides), "private");
});

test("a nested hidden split destination folder with its own access record leaves the restored visible folder team-visible", async () => {
  const { store } = objectStore([]);
  const HIDDEN_DEST = "0190aaaa-0000-7000-8000-0000000005a1";
  const HIDDEN_SUB = "0190aaaa-0000-7000-8000-0000000005a2";
  const DEST_VISIBLE = "0190aaaa-0000-7000-8000-0000000005a3";
  const HIDDEN_SRC = "0190aaaa-0000-7000-8000-0000000005a4";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-hidden", noteId: HIDDEN_SRC, path: "projects/pack/h.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-dest", noteId: HIDDEN_DEST, path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-sub", noteId: HIDDEN_SUB, path: "archive/projects/pack/sub", kind: "folder", at: 1 },
    { id: "row-arch-visible", noteId: DEST_VISIBLE, path: "archive/projects/pack/sub/v.md", kind: "file", storageKey: "notes/v.md", etag: "e-v", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: HIDDEN_DEST, kind: "folder", path: "archive/projects/pack", base: "private", grantees: [] },
    { token: HIDDEN_SUB, kind: "folder", path: "archive/projects/pack/sub", base: "private", grantees: [] },
    { token: DEST_VISIBLE, kind: "file", path: "archive/projects/pack/sub/v.md", base: "team", grantees: [] },
    { token: HIDDEN_SRC, kind: "file", path: "projects/pack/h.md", base: "private", grantees: [] },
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
  assert.equal(pathOf(store, "row-arch-dest"), "archive/projects/pack (3)");
  assert.equal(pathOf(store, "row-arch-sub"), "archive/projects/pack (3)/sub");
  assert.equal(pathOf(store, "row-arch-visible"), "archive/projects/pack/sub/v.md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/pack/sub", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/sub/v.md", rules.rules, rules.overrides), "team");
});

test("a visible folder merges into a split destination with a nested hidden folder that has its own access record", async () => {
  const { store } = objectStore([]);
  const HIDDEN_DEST = "0190aaaa-0000-7000-8000-0000000005b1";
  const HIDDEN_SUB = "0190aaaa-0000-7000-8000-0000000005b2";
  const DEST_VISIBLE = "0190aaaa-0000-7000-8000-0000000005b3";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-sub", path: "projects/pack/sub", kind: "folder", at: 1 },
    { id: "row-src-n", noteId: VISIBLE, path: "projects/pack/sub/n.md", kind: "file", storageKey: "notes/n.md", etag: "e-n", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-dest", noteId: HIDDEN_DEST, path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-sub", noteId: HIDDEN_SUB, path: "archive/projects/pack/sub", kind: "folder", at: 1 },
    { id: "row-arch-visible", noteId: DEST_VISIBLE, path: "archive/projects/pack/sub/v.md", kind: "file", storageKey: "notes/v.md", etag: "e-v", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: VISIBLE, kind: "file", path: "projects/pack/sub/n.md", base: "team", grantees: [] },
    { token: HIDDEN_DEST, kind: "folder", path: "archive/projects/pack", base: "private", grantees: [] },
    { token: HIDDEN_SUB, kind: "folder", path: "archive/projects/pack/sub", base: "private", grantees: [] },
    { token: DEST_VISIBLE, kind: "file", path: "archive/projects/pack/sub/v.md", base: "team", grantees: [] },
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
  assert.equal(pathOf(store, "row-src-n"), "archive/projects/pack/sub/n.md");
  assert.equal(pathOf(store, "row-arch-visible"), "archive/projects/pack/sub/v.md");
  assert.equal(pathOf(store, "row-arch-sub"), "archive/projects/pack (2)/sub");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/pack/sub", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/sub/n.md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/sub/v.md", rules.rules, rules.overrides), "team");
});

test("a note hidden only by a case-folded private override stays private when its twin is numbered apart in the merge", async () => {
  const { store, mirror } = objectStore([]);
  const KEEP = "0190aaaa-0000-7000-8000-0000000006a1";
  const PRIV = "0190aaaa-0000-7000-8000-0000000006a2";
  const FOLDED = "0190aaaa-0000-7000-8000-0000000006a3";
  const ARCH = "0190aaaa-0000-7000-8000-0000000006a4";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-keep", noteId: KEEP, path: "projects/pack/keep.md", kind: "file", storageKey: "notes/keep.md", etag: "e-k", at: 1 },
    { id: "row-priv-h", noteId: PRIV, path: "projects/pack/h.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
    { id: "row-fold-hidden", noteId: FOLDED, path: "projects/pack/H.md", kind: "file", storageKey: "notes/H.md", etag: "e-H", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-h", noteId: ARCH, path: "archive/projects/pack/h.md", kind: "file", storageKey: "notes/arch.md", etag: "e-a", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: KEEP, kind: "file", path: "projects/pack/keep.md", base: "team", grantees: [] },
    { token: PRIV, kind: "file", path: "projects/pack/h.md", base: "private", grantees: [] },
    { token: ARCH, kind: "file", path: "archive/projects/pack/h.md", base: "team", grantees: [] },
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
  assert.equal(answer.count, 1);
  const hiddenFold = pathOf(store, "row-fold-hidden");
  const privTwin = pathOf(store, "row-priv-h");
  assert.equal(pathOf(store, "row-keep"), "archive/projects/pack/keep.md");
  assert.equal(pathOf(store, "row-arch-h"), "archive/projects/pack/h.md");
  assert.notEqual(hiddenFold.toLowerCase(), privTwin.toLowerCase());
  assert.notEqual(hiddenFold.toLowerCase(), "archive/projects/pack/h.md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility(hiddenFold, rules.rules, rules.overrides), "private");
  assert.equal(effectiveVisibility(privTwin, rules.rules, rules.overrides), "private");
  assert.equal(effectiveVisibility("archive/projects/pack/h.md", rules.rules, rules.overrides), "team");
  const pins = mirror.pending(50).map((entry) => entry.change).filter((change) => change.op === "narrowBases").flatMap((change) => change.record.rows);
  assert.ok(pins.some((pin) => pin.rowId === "row-fold-hidden" && pin.base === "private"));
});

test("a hidden private note carried beside a visible case-folded destination note lands numbered clear and leaves it team", async () => {
  const { store } = objectStore([]);
  const KEEP = "0190aaaa-0000-7000-8000-0000000006b1";
  const HIDDEN = "0190aaaa-0000-7000-8000-0000000006b2";
  const VISIBLE_DEST = "0190aaaa-0000-7000-8000-0000000006b3";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-keep", noteId: KEEP, path: "projects/pack/keep.md", kind: "file", storageKey: "notes/keep.md", etag: "e-k", at: 1 },
    { id: "row-hidden", noteId: HIDDEN, path: "projects/pack/h.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-visible", noteId: VISIBLE_DEST, path: "archive/projects/pack/H.md", kind: "file", storageKey: "notes/H.md", etag: "e-H", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: KEEP, kind: "file", path: "projects/pack/keep.md", base: "team", grantees: [] },
    { token: HIDDEN, kind: "file", path: "projects/pack/h.md", base: "private", grantees: [] },
    { token: VISIBLE_DEST, kind: "file", path: "archive/projects/pack/H.md", base: "team", grantees: [] },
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
  const hidden = pathOf(store, "row-hidden");
  assert.equal(pathOf(store, "row-keep"), "archive/projects/pack/keep.md");
  assert.equal(pathOf(store, "row-arch-visible"), "archive/projects/pack/H.md");
  assert.notEqual(hidden.toLowerCase(), "archive/projects/pack/h.md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility(hidden, rules.rules, rules.overrides), "private");
  assert.equal(effectiveVisibility("archive/projects/pack/H.md", rules.rules, rules.overrides), "team");
});

test("a hidden folder carried beside a visible case-folded destination folder avoids its fold", async () => {
  const { store } = objectStore([]);
  const KEEP = "0190aaaa-0000-7000-8000-0000000006c1";
  const HIDDEN_NOTE = "0190aaaa-0000-7000-8000-0000000006c2";
  const VISIBLE_DEST = "0190aaaa-0000-7000-8000-0000000006c3";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-keep", noteId: KEEP, path: "projects/pack/keep.md", kind: "file", storageKey: "notes/keep.md", etag: "e-k", at: 1 },
    { id: "row-src-sub", path: "projects/pack/sub", kind: "folder", at: 1 },
    { id: "row-hidden", noteId: HIDDEN_NOTE, path: "projects/pack/sub/h.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-sub", path: "archive/projects/pack/Sub", kind: "folder", at: 1 },
    { id: "row-arch-visible", noteId: VISIBLE_DEST, path: "archive/projects/pack/Sub/H.md", kind: "file", storageKey: "notes/H.md", etag: "e-H", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: KEEP, kind: "file", path: "projects/pack/keep.md", base: "team", grantees: [] },
    { token: "row-src-sub", kind: "folder", path: "projects/pack/sub", base: "private", grantees: [] },
    { token: HIDDEN_NOTE, kind: "file", path: "projects/pack/sub/h.md", base: "private", grantees: [] },
    { token: "row-arch-sub", kind: "folder", path: "archive/projects/pack/Sub", base: "team", grantees: [] },
    { token: VISIBLE_DEST, kind: "file", path: "archive/projects/pack/Sub/H.md", base: "team", grantees: [] },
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
  assert.equal(pathOf(store, "row-hidden"), "archive/projects/pack/sub (2)/h.md");
  assert.equal(pathOf(store, "row-arch-sub"), "archive/projects/pack/Sub");
  assert.equal(pathOf(store, "row-arch-visible"), "archive/projects/pack/Sub/H.md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/pack/sub (2)/h.md", rules.rules, rules.overrides), "private");
  assert.equal(effectiveVisibility("archive/projects/pack/Sub/H.md", rules.rules, rules.overrides), "team");
});

test("a hidden row displaced from a numbered target avoids a visible case-folded destination note", async () => {
  const { store } = objectStore([]);
  const SRC = "0190aaaa-0000-7000-8000-0000000006d1";
  const HIDDEN = "0190aaaa-0000-7000-8000-0000000006d2";
  const VISIBLE_DEST = "0190aaaa-0000-7000-8000-0000000006d3";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-a", noteId: SRC, path: "projects/pack/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-hidden", noteId: HIDDEN, path: "archive/projects/pack/A.md", kind: "file", storageKey: "notes/A.md", etag: "e-A", at: 1 },
    { id: "row-arch-visible", noteId: VISIBLE_DEST, path: "archive/projects/pack/a (2).md", kind: "file", storageKey: "notes/a2.md", etag: "e-a2", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: "row-src-pack", kind: "folder", path: "projects/pack", base: "team", grantees: [] },
    { token: SRC, kind: "file", path: "projects/pack/a.md", base: "team", grantees: [] },
    { token: HIDDEN, kind: "file", path: "archive/projects/pack/A.md", base: "private", grantees: [] },
    { token: VISIBLE_DEST, kind: "file", path: "archive/projects/pack/a (2).md", base: "team", grantees: [] },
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
  assert.equal(pathOf(store, "row-src-a"), "archive/projects/pack/a.md");
  assert.equal(pathOf(store, "row-arch-hidden"), "archive/projects/pack/A (3).md");
  assert.equal(pathOf(store, "row-arch-visible"), "archive/projects/pack/a (2).md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/pack/A (3).md", rules.rules, rules.overrides), "private");
  assert.equal(effectiveVisibility("archive/projects/pack/a.md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/a (2).md", rules.rules, rules.overrides), "team");
});

test("a visible note merging beside a visible case-folded archive note is numbered past as main does", async () => {
  const { store } = objectStore([]);
  const SRC = "0190aaaa-0000-7000-8000-0000000006e1";
  const DEST = "0190aaaa-0000-7000-8000-0000000006e2";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src", noteId: SRC, path: "projects/pack/notes.md", kind: "file", storageKey: "notes/notes.md", etag: "e-n", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-dest", noteId: DEST, path: "archive/projects/pack/Notes.md", kind: "file", storageKey: "notes/Notes.md", etag: "e-N", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: SRC, kind: "file", path: "projects/pack/notes.md", base: "team", grantees: [] },
    { token: DEST, kind: "file", path: "archive/projects/pack/Notes.md", base: "team", grantees: [] },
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
  assert.equal(pathOf(store, "row-src"), "archive/projects/pack/notes (2).md");
  assert.equal(pathOf(store, "row-dest"), "archive/projects/pack/Notes.md");
  const after = store.access.set();
  const live = store.access.liveOf();
  const rules = renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
  assert.equal(effectiveVisibility("archive/projects/pack/notes (2).md", rules.rules, rules.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/Notes.md", rules.rules, rules.overrides), "team");
});
