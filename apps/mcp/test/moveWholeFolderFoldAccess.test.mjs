// Whole-folder fold regressions for access-list survival, guest-visible folder rows and sibling-folder folds:
// list-shared covers keep their grantees through a carry, a covered team folder row with a guest list keeps the
// guest's access to its children while the folder row stays hidden, and a hidden row narrowed by a fold-equal
// override in a sibling folder left behind keeps its visibility when its own folder moves or archives.
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderAccess, accessNamesFor } from "../src/privacy/rowAccess.js";
import { effectiveVisibility, canSee } from "../src/privacy/engine.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { TEAM, objectStore, setOf, toAccessRow, push, callMove, pathOf } from "./helpers/wholeFolderStore.mjs";

function liveAccessRows(store) {
  const after = store.access.set();
  const live = store.access.liveOf();
  return withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path })));
}
function rules(store, audience) {
  return renderAccess(liveAccessRows(store), audience);
}
function guestNames(store, email = "guest@example.com") {
  return new Set(accessNamesFor({ emails: [email], member: false, account: false }, liveAccessRows(store)));
}
function guestCanSee(store, path, email = "guest@example.com") {
  const rendered = rules(store, "guest");
  return canSee(path, "team", rendered.rules, rendered.overrides, guestNames(store, email));
}
function effective(store, path, audience = "member") {
  const rendered = rules(store, audience);
  return effectiveVisibility(path, rendered.rules, rendered.overrides);
}

test("a list-shared private cover keeps its grantee list when its fold-hidden twin is pinned in an archive merge", async () => {
  const { store, mirror } = objectStore([]);
  const KEEP = "0190aaaa-0000-7000-8000-0000000009a1";
  const PRIV = "0190aaaa-0000-7000-8000-0000000009a2";
  const FOLD = "0190aaaa-0000-7000-8000-0000000009a3";
  const grantee = { kind: "user", id: "user_9", role: "view" };
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-keep", noteId: KEEP, path: "projects/pack/keep.md", kind: "file", storageKey: "notes/keep.md", etag: "e-k", at: 1 },
    { id: "row-priv", noteId: PRIV, path: "projects/pack/H.md", kind: "file", storageKey: "notes/H.md", etag: "e-H", at: 1 },
    { id: "row-fold", noteId: FOLD, path: "projects/pack/h.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-src-pack", kind: "folder", path: "projects/pack", base: "team", grantees: [] },
    { token: KEEP, kind: "file", path: "projects/pack/keep.md", base: "team", grantees: [] },
    { token: PRIV, kind: "file", path: "projects/pack/H.md", base: "private", grantees: [grantee] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
  ]);
  await push(store, set);
  assert.equal(effective(store, "projects/pack/H.md"), `@#${PRIV}`);

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.count, 1);
  assert.deepEqual(answer.files.map((file) => file.from), ["projects/pack/keep.md"]);
  const held = store.access.set().rows.find((row) => row.token === PRIV && row.kind === "file");
  assert.equal(held.base, "private");
  assert.deepEqual(held.grantees, [grantee]);
  assert.equal(effective(store, pathOf(store, "row-priv")), `@#${PRIV}`);
  const fold = store.access.set().rows.find((row) => row.token === FOLD && row.kind === "file");
  assert.deepEqual(fold.grantees, [grantee]);
  const pins = mirror.pending(100).map((entry) => entry.change).filter((change) => change.op === "narrowBases").flatMap((change) => change.record.rows);
  const privPin = pins.find((pin) => pin.rowId === "row-priv");
  assert.ok(privPin === undefined || (privPin.grantees ?? []).some((item) => item.id === "user_9"));
});

test("a list-shared private cover keeps its grantees when displaced before its fold-hidden twin in an archive", async () => {
  const { store } = objectStore([]);
  const SRC = "0190aaaa-0000-7000-8000-0000000009b1";
  const TAKEN = "0190aaaa-0000-7000-8000-0000000009b2";
  const PRIV = "0190aaaa-0000-7000-8000-0000000009b3";
  const FOLD = "0190aaaa-0000-7000-8000-0000000009b4";
  const grantee = { kind: "user", id: "user_9", role: "view" };
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src", noteId: SRC, path: "projects/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-taken", noteId: TAKEN, path: "archive/projects/a.md", kind: "file", storageKey: "notes/taken.md", etag: "e-t", at: 1 },
    { id: "row-priv", noteId: PRIV, path: "archive/projects/a (2).md", kind: "file", storageKey: "notes/p2.md", etag: "e-p2", at: 1 },
    { id: "row-fold", noteId: FOLD, path: "archive/projects/A (2).md", kind: "file", storageKey: "notes/f2.md", etag: "e-f2", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: SRC, kind: "file", path: "projects/a.md", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: TAKEN, kind: "file", path: "archive/projects/a.md", base: "team", grantees: [] },
    { token: PRIV, kind: "file", path: "archive/projects/a (2).md", base: "private", grantees: [grantee] },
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
  assert.equal(pathOf(store, "row-src"), "archive/projects/a (2).md");
  const priv = store.access.set().rows.find((row) => row.token === PRIV && row.kind === "file");
  const fold = store.access.set().rows.find((row) => row.token === FOLD && row.kind === "file");
  assert.deepEqual(priv.grantees, [grantee]);
  assert.deepEqual(fold.grantees, [grantee]);
  assert.equal(effective(store, pathOf(store, "row-priv")), `@#${PRIV}`);
  assert.equal(effective(store, pathOf(store, "row-fold")), `@#${FOLD}`);
});

test("a covered team folder row with a guest list keeps the guest's access to its child on a whole-folder move", async () => {
  const { store } = objectStore([]);
  const KEEP = "0190aaaa-0000-7000-8000-0000000009c1";
  const HIDDEN = "0190aaaa-0000-7000-8000-0000000009c2";
  const CHILD = "0190aaaa-0000-7000-8000-0000000009c3";
  const guest = { kind: "email", id: "guest@example.com", role: "view" };
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", at: 1 },
    { id: "row-src", path: "projects/Cafe\u0301", kind: "folder", at: 1 },
    { id: "row-keep", noteId: KEEP, path: "projects/Cafe\u0301/keep.md", kind: "file", storageKey: "notes/keep.md", etag: "e-k", at: 1 },
    { id: "row-hidden", noteId: HIDDEN, path: "projects/Cafe\u0301/A.md", kind: "file", storageKey: "notes/A.md", etag: "e-A", at: 1 },
    { id: "row-twin", path: "projects/Caf\u00e9", kind: "folder", at: 1 },
    { id: "row-folder", path: "projects/Caf\u00e9/A.md", kind: "folder", at: 1 },
    { id: "row-child", noteId: CHILD, path: "projects/Caf\u00e9/A.md/c.md", kind: "file", storageKey: "notes/c.md", etag: "e-c", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: "row-src", kind: "folder", path: "projects/Cafe\u0301", base: "team", grantees: [] },
    { token: KEEP, kind: "file", path: "projects/Cafe\u0301/keep.md", base: "team", grantees: [] },
    { token: HIDDEN, kind: "file", path: "projects/Cafe\u0301/A.md", base: "private", grantees: [] },
    { token: "row-twin", kind: "folder", path: "projects/Caf\u00e9", base: "team", grantees: [] },
    { token: "row-folder", kind: "folder", path: "projects/Caf\u00e9/A.md", base: "team", grantees: [guest] },
  ]);
  await push(store, set);
  const childPath = "projects/Caf\u00e9/A.md/c.md";
  assert.equal(guestCanSee(store, childPath), true);
  assert.equal(effective(store, "projects/Caf\u00e9/A.md"), "private");

  const answer = await (await callMove(store, {
    from: "projects/Cafe\u0301",
    to: "archive/Cafe\u0301",
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-src"), "archive/Cafe\u0301");
  assert.equal(pathOf(store, "row-folder"), "projects/Caf\u00e9/A.md");
  assert.equal(pathOf(store, "row-child"), childPath);
  assert.equal(effective(store, "projects/Caf\u00e9/A.md"), "private");
  assert.equal(guestCanSee(store, "projects/Caf\u00e9/A.md"), false);
  assert.equal(effective(store, childPath, "member"), "team");
  assert.equal(guestCanSee(store, childPath), true);
  assert.equal(effective(store, childPath, "guest").startsWith("@#"), true);
});

test("a covered team folder row with a guest list keeps the guest's access to its child through an archive split", async () => {
  const { store } = objectStore([]);
  const SRC = "0190aaaa-0000-7000-8000-0000000009d1";
  const CHILD = "0190aaaa-0000-7000-8000-0000000009d2";
  const COVER = "0190aaaa-0000-7000-8000-0000000009d3";
  const guest = { kind: "email", id: "guest@example.com", role: "view" };
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src", noteId: SRC, path: "projects/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-folder", path: "archive/projects/a.md", kind: "folder", at: 1 },
    { id: "row-child", noteId: CHILD, path: "archive/projects/a.md/c.md", kind: "file", storageKey: "notes/c.md", etag: "e-c", at: 1 },
    { id: "row-cover", noteId: COVER, path: "archive/projects/A.md", kind: "file", storageKey: "notes/A.md", etag: "e-A", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: SRC, kind: "file", path: "projects/a.md", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: "row-arch-projects", kind: "folder", path: "archive/projects", base: "team", grantees: [] },
    { token: "row-folder", kind: "folder", path: "archive/projects/a.md", base: "team", grantees: [guest] },
    { token: COVER, kind: "file", path: "archive/projects/A.md", base: "private", grantees: [] },
  ]);
  await push(store, set);
  assert.equal(effective(store, "archive/projects/a.md"), "private");
  assert.equal(guestCanSee(store, "archive/projects/a.md/c.md"), true);

  const answer = await (await callMove(store, {
    from: "projects/a.md",
    archive: { root: "archive", roots: ["archive"] },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  const childPath = pathOf(store, "row-child");
  assert.equal(effective(store, childPath, "member"), "team");
  assert.equal(guestCanSee(store, childPath), true);
  assert.equal(effective(store, pathOf(store, "row-folder")), "private");
  assert.equal(guestCanSee(store, pathOf(store, "row-folder")), false);
});

test("a whole-folder move of a folder whose hidden row folds onto a sibling folder's private override keeps it private", async () => {
  const { store } = objectStore([]);
  const HIDDEN = "0190aaaa-0000-7000-8000-0000000009e1";
  const COVER = "0190aaaa-0000-7000-8000-0000000009e2";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-sub", path: "projects/pack/Sub", kind: "folder", at: 1 },
    { id: "row-sub-fold", path: "projects/pack/sub", kind: "folder", at: 1 },
    { id: "row-hidden", noteId: HIDDEN, path: "projects/pack/Sub/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-cover", noteId: COVER, path: "projects/pack/sub/A.md", kind: "file", storageKey: "notes/A.md", etag: "e-A", at: 1 },
    { id: "row-dest", path: "dest", kind: "folder", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-pack", kind: "folder", path: "projects/pack", base: "team", grantees: [] },
    { token: "row-sub", kind: "folder", path: "projects/pack/Sub", base: "team", grantees: [] },
    { token: "row-sub-fold", kind: "folder", path: "projects/pack/sub", base: "team", grantees: [] },
    { token: COVER, kind: "file", path: "projects/pack/sub/A.md", base: "private", grantees: [] },
    { token: "row-dest", kind: "folder", path: "dest", base: "team", grantees: [] },
  ]);
  await push(store, set);
  assert.equal(effective(store, "projects/pack/Sub/a.md"), "private");

  const answer = await (await callMove(store, {
    from: "projects/pack/Sub",
    to: "dest/Sub",
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-hidden"), "dest/Sub/a.md");
  assert.equal(effective(store, "dest/Sub/a.md"), "private");
  assert.equal(effective(store, "dest/Sub/a.md", "guest"), "private");
});

test("archiving a non-ASCII folder whose hidden row folds onto a sibling's private override keeps it private", async () => {
  const { store } = objectStore([]);
  const HIDDEN = "0190aaaa-0000-7000-8000-0000000009f1";
  const COVER = "0190aaaa-0000-7000-8000-0000000009f2";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-sub", path: "projects/pack/S\u00fcb", kind: "folder", at: 1 },
    { id: "row-sub-fold", path: "projects/pack/s\u00fcb", kind: "folder", at: 1 },
    { id: "row-hidden", noteId: HIDDEN, path: "projects/pack/S\u00fcb/\u00e9.md", kind: "file", storageKey: "notes/e.md", etag: "e-e", at: 1 },
    { id: "row-cover", noteId: COVER, path: "projects/pack/s\u00fcb/\u00c9.md", kind: "file", storageKey: "notes/E.md", etag: "e-E", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-pack", kind: "folder", path: "projects/pack", base: "team", grantees: [] },
    { token: "row-sub", kind: "folder", path: "projects/pack/S\u00fcb", base: "team", grantees: [] },
    { token: "row-sub-fold", kind: "folder", path: "projects/pack/s\u00fcb", base: "team", grantees: [] },
    { token: COVER, kind: "file", path: "projects/pack/s\u00fcb/\u00c9.md", base: "private", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
  ]);
  await push(store, set);
  assert.equal(effective(store, "projects/pack/S\u00fcb/\u00e9.md"), "private");

  const answer = await (await callMove(store, {
    from: "projects/pack/S\u00fcb",
    archive: { root: "archive", roots: ["archive"] },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-hidden"), "archive/projects/pack/S\u00fcb/\u00e9.md");
  assert.equal(effective(store, pathOf(store, "row-hidden")), "private");
});
