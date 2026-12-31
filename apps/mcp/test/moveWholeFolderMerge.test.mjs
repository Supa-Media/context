import assert from "node:assert/strict";
import { test } from "node:test";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { effectiveVisibility } from "../src/privacy/engine.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { WS, TEAM, TAKEN, VISIBLE, objectStore, setOf, toAccessRow, rendered, push, callMove, pathOf } from "./helpers/wholeFolderStore.mjs";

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
