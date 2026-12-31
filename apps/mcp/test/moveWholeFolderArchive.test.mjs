import assert from "node:assert/strict";
import { test } from "node:test";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { effectiveVisibility } from "../src/privacy/engine.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { WS, TEAM, TAKEN, VISIBLE, objectStore, setOf, toAccessRow, rendered, push, callMove, pathOf } from "./helpers/wholeFolderStore.mjs";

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

