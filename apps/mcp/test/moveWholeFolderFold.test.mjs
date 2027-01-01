// Whole-folder archive and merge regressions around case-folded hidden rows and overrides (`moveWrites.js`,
// `accessMove.js`): displacing a hidden fold twin or moving a narrowing override must never widen a live fold-mate,
// and a visible merge numbers past a hidden destination folder holding visible content at a numbered slot.
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderAccess } from "../src/privacy/rowAccess.js";
import { effectiveVisibility } from "../src/privacy/engine.js";
import { withChatSeal } from "./helpers/chatSeal.mjs";
import { TEAM, TAKEN, objectStore, setOf, toAccessRow, push, callMove, pathOf } from "./helpers/wholeFolderStore.mjs";

function memberRules(store) {
  const after = store.access.set();
  const live = store.access.liveOf();
  return renderAccess(withChatSeal(after.rows.map((row) => ({ ...toAccessRow(row), path: live(row) ?? row.path }))), "member");
}

test("displacing a hidden case-folded folder twin in an archive merge leaves the destination note it narrowed private", async () => {
  const { store } = objectStore([]);
  const SRC = "0190aaaa-0000-7000-8000-0000000007a1";
  const PACK_H = "0190aaaa-0000-7000-8000-0000000007a2";
  const PACK_FOLDER = "0190aaaa-0000-7000-8000-0000000007a3";
  const PACK_FOLDER_H = "0190aaaa-0000-7000-8000-0000000007a4";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-x", noteId: SRC, path: "projects/pack/x.md", kind: "file", storageKey: "notes/x.md", etag: "e-x", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-h", noteId: PACK_H, path: "archive/projects/pack/h.md", kind: "file", storageKey: "notes/h.md", etag: "e-h", at: 1 },
    { id: "row-arch-twin", noteId: PACK_FOLDER, path: "archive/projects/Pack", kind: "folder", at: 1 },
    { id: "row-arch-twin-h", noteId: PACK_FOLDER_H, path: "archive/projects/Pack/h.md", kind: "file", storageKey: "notes/H.md", etag: "e-H", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-src-pack", kind: "folder", path: "projects/pack", base: "team", grantees: [] },
    { token: SRC, kind: "file", path: "projects/pack/x.md", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: "row-arch-pack", kind: "folder", path: "archive/projects/pack", base: "team", grantees: [] },
    { token: PACK_H, kind: "file", path: "archive/projects/pack/h.md", base: "team", grantees: [] },
    { token: PACK_FOLDER, kind: "folder", path: "archive/projects/Pack", base: "private", grantees: [] },
    { token: PACK_FOLDER_H, kind: "file", path: "archive/projects/Pack/h.md", base: "private", grantees: [] },
  ]);
  await push(store, set);
  const before = memberRules(store);
  assert.equal(effectiveVisibility("archive/projects/pack/h.md", before.rules, before.overrides), "private");

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-src-x"), "archive/projects/pack/x.md");
  assert.notEqual(pathOf(store, "row-arch-twin").toLowerCase(), "archive/projects/pack");
  const after = memberRules(store);
  assert.equal(effectiveVisibility("archive/projects/pack/x.md", after.rules, after.overrides), "team");
  assert.equal(effectiveVisibility(pathOf(store, "row-arch-h"), after.rules, after.overrides), "private");
  assert.equal(effectiveVisibility(pathOf(store, "row-arch-twin-h"), after.rules, after.overrides), "private");
  const pins = store.mirror.pending(50).map((entry) => entry.change).filter((change) => change.op === "narrowBases").flatMap((change) => change.record.rows);
  assert.ok(pins.some((pin) => pin.rowId === "row-arch-h" && pin.base === "private"));
});

test("a visible merge numbers past an exact hidden destination folder holding visible content at a numbered slot", async () => {
  const { store } = objectStore([]);
  const N0 = "0190aaaa-0000-7000-8000-0000000007b1";
  const M0 = "0190aaaa-0000-7000-8000-0000000007b2";
  const V = "0190aaaa-0000-7000-8000-0000000007b3";
  const HIDDEN_SLOT = "0190aaaa-0000-7000-8000-0000000007b4";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-secret", path: "projects/pack/secret", kind: "folder", at: 1 },
    { id: "row-n0", noteId: N0, path: "projects/pack/secret/n0.md", kind: "file", storageKey: "notes/n0.md", etag: "e-n", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-arch-secret", path: "archive/projects/pack/Secret", kind: "folder", at: 1 },
    { id: "row-m0", noteId: M0, path: "archive/projects/pack/Secret/m0.md", kind: "file", storageKey: "notes/m0.md", etag: "e-m", at: 1 },
    { id: "row-arch-slot", noteId: HIDDEN_SLOT, path: "archive/projects/pack/secret (2)", kind: "folder", at: 1 },
    { id: "row-v", noteId: V, path: "archive/projects/pack/secret (2)/v.md", kind: "file", storageKey: "notes/v.md", etag: "e-v", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-src-pack", kind: "folder", path: "projects/pack", base: "team", grantees: [] },
    { token: "row-src-secret", kind: "folder", path: "projects/pack/secret", base: "team", grantees: [] },
    { token: N0, kind: "file", path: "projects/pack/secret/n0.md", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: "row-arch-pack", kind: "folder", path: "archive/projects/pack", base: "team", grantees: [] },
    { token: "row-arch-secret", kind: "folder", path: "archive/projects/pack/Secret", base: "team", grantees: [] },
    { token: M0, kind: "file", path: "archive/projects/pack/Secret/m0.md", base: "team", grantees: [] },
    { token: HIDDEN_SLOT, kind: "folder", path: "archive/projects/pack/secret (2)", base: "private", grantees: [] },
    { token: V, kind: "file", path: "archive/projects/pack/secret (2)/v.md", base: "team", grantees: [] },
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
  assert.equal(pathOf(store, "row-src-secret"), "archive/projects/pack/secret (3)");
  assert.equal(pathOf(store, "row-n0"), "archive/projects/pack/secret (3)/n0.md");
  assert.equal(pathOf(store, "row-arch-secret"), "archive/projects/pack/Secret");
  assert.equal(pathOf(store, "row-arch-slot"), "archive/projects/pack/secret (2)");
  assert.equal(pathOf(store, "row-v"), "archive/projects/pack/secret (2)/v.md");
  const after = memberRules(store);
  assert.equal(effectiveVisibility("archive/projects/pack/secret (3)/n0.md", after.rules, after.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/secret (2)/v.md", after.rules, after.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/pack/Secret/m0.md", after.rules, after.overrides), "team");
});

test("a merge moving a private override row first leaves its fold-hidden source twin private and uncounted", async () => {
  const { store } = objectStore([]);
  const KEEP = "0190aaaa-0000-7000-8000-0000000007c1";
  const PRIV = "0190aaaa-0000-7000-8000-0000000007c2";
  const FOLD = "0190aaaa-0000-7000-8000-0000000007c3";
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
    { token: PRIV, kind: "file", path: "projects/pack/H.md", base: "private", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
  ]);
  await push(store, set);
  const before = memberRules(store);
  assert.equal(effectiveVisibility("projects/pack/h.md", before.rules, before.overrides), "private");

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
  assert.equal(pathOf(store, "row-keep"), "archive/projects/pack/keep.md");
  const after = memberRules(store);
  assert.equal(effectiveVisibility(pathOf(store, "row-keep"), after.rules, after.overrides), "team");
  assert.equal(effectiveVisibility(pathOf(store, "row-priv"), after.rules, after.overrides), "private");
  assert.equal(effectiveVisibility(pathOf(store, "row-fold"), after.rules, after.overrides), "private");
});

test("an archive displacing a hidden destination row before its hidden case-folded twin leaves the twin private", async () => {
  const { store } = objectStore([]);
  const SRC = "0190aaaa-0000-7000-8000-0000000007d1";
  const TAKEN = "0190aaaa-0000-7000-8000-0000000007d2";
  const PRIV = "0190aaaa-0000-7000-8000-0000000007d3";
  const FOLD = "0190aaaa-0000-7000-8000-0000000007d4";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-a", noteId: SRC, path: "projects/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-taken", noteId: TAKEN, path: "archive/projects/a.md", kind: "file", storageKey: "notes/taken.md", etag: "e-t", at: 1 },
    { id: "row-priv2", noteId: PRIV, path: "archive/projects/a (2).md", kind: "file", storageKey: "notes/p2.md", etag: "e-p2", at: 1 },
    { id: "row-fold2", noteId: FOLD, path: "archive/projects/A (2).md", kind: "file", storageKey: "notes/f2.md", etag: "e-f2", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: SRC, kind: "file", path: "projects/a.md", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: TAKEN, kind: "file", path: "archive/projects/a.md", base: "team", grantees: [] },
    { token: PRIV, kind: "file", path: "archive/projects/a (2).md", base: "private", grantees: [] },
  ]);
  await push(store, set);
  const before = memberRules(store);
  assert.equal(effectiveVisibility("archive/projects/A (2).md", before.rules, before.overrides), "private");

  const answer = await (await callMove(store, {
    from: "projects/a.md",
    archive: { root: "archive", roots: ["archive"] },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-src-a"), "archive/projects/a (2).md");
  assert.equal(pathOf(store, "row-taken"), "archive/projects/a.md");
  const privPath = pathOf(store, "row-priv2");
  const foldPath = pathOf(store, "row-fold2");
  assert.notEqual(privPath.toLowerCase(), "archive/projects/a (2).md");
  assert.notEqual(foldPath.toLowerCase(), "archive/projects/a (2).md");
  assert.notEqual(privPath.toLowerCase(), foldPath.toLowerCase());
  const after = memberRules(store);
  assert.equal(effectiveVisibility("archive/projects/a (2).md", after.rules, after.overrides), "team");
  assert.equal(effectiveVisibility("archive/projects/a.md", after.rules, after.overrides), "team");
  assert.equal(effectiveVisibility(privPath, after.rules, after.overrides), "private");
  assert.equal(effectiveVisibility(foldPath, after.rules, after.overrides), "private");
});

test("a merge displacing a hidden destination private twin first leaves its exact fold-hidden row private", async () => {
  const { store } = objectStore([]);
  const SRC = "0190aaaa-0000-7000-8000-0000000007e1";
  const PRIV = "0190aaaa-0000-7000-8000-0000000007e2";
  const FOLD = "0190aaaa-0000-7000-8000-0000000007e3";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-src-a", noteId: SRC, path: "projects/pack/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
    { id: "row-priv", noteId: PRIV, path: "archive/projects/pack/A.md", kind: "file", storageKey: "notes/A.md", etag: "e-A", at: 1 },
    { id: "row-fold", noteId: FOLD, path: "archive/projects/pack/a.md", kind: "file", storageKey: "notes/a-dest.md", etag: "e-ad", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-src-pack", kind: "folder", path: "projects/pack", base: "team", grantees: [] },
    { token: SRC, kind: "file", path: "projects/pack/a.md", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: "row-arch-pack", kind: "folder", path: "archive/projects/pack", base: "team", grantees: [] },
    { token: PRIV, kind: "file", path: "archive/projects/pack/A.md", base: "private", grantees: [] },
  ]);
  await push(store, set);
  const before = memberRules(store);
  assert.equal(effectiveVisibility("archive/projects/pack/a.md", before.rules, before.overrides), "private");

  const answer = await (await callMove(store, {
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.count, 1);
  assert.deepEqual(answer.files.map((file) => file.from), ["projects/pack/a.md"]);
  assert.equal(pathOf(store, "row-src-a"), "archive/projects/pack/a.md");
  const privPath = pathOf(store, "row-priv");
  const foldPath = pathOf(store, "row-fold");
  assert.notEqual(privPath.toLowerCase(), "archive/projects/pack/a.md");
  assert.notEqual(foldPath.toLowerCase(), "archive/projects/pack/a.md");
  assert.notEqual(privPath.toLowerCase(), foldPath.toLowerCase());
  const after = memberRules(store);
  assert.equal(effectiveVisibility("archive/projects/pack/a.md", after.rules, after.overrides), "team");
  assert.equal(effectiveVisibility(privPath, after.rules, after.overrides), "private");
  assert.equal(effectiveVisibility(foldPath, after.rules, after.overrides), "private");
});

test("a merge moving a private non-ASCII override first leaves its fold-hidden twin private and uncounted", async () => {
  const { store } = objectStore([]);
  const KEEP = "0190aaaa-0000-7000-8000-0000000008a1";
  const PRIV = "0190aaaa-0000-7000-8000-0000000008a2";
  const FOLD = "0190aaaa-0000-7000-8000-0000000008a3";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-keep", noteId: KEEP, path: "projects/pack/keep.md", kind: "file", storageKey: "notes/keep.md", etag: "e-k", at: 1 },
    { id: "row-priv", noteId: PRIV, path: "projects/pack/\u00c9.md", kind: "file", storageKey: "notes/E.md", etag: "e-E", at: 1 },
    { id: "row-fold", noteId: FOLD, path: "projects/pack/\u00e9.md", kind: "file", storageKey: "notes/e.md", etag: "e-e", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-src-pack", kind: "folder", path: "projects/pack", base: "team", grantees: [] },
    { token: KEEP, kind: "file", path: "projects/pack/keep.md", base: "team", grantees: [] },
    { token: PRIV, kind: "file", path: "projects/pack/\u00c9.md", base: "private", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
  ]);
  await push(store, set);
  const before = memberRules(store);
  assert.equal(effectiveVisibility("projects/pack/\u00e9.md", before.rules, before.overrides), "private");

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
  assert.equal(pathOf(store, "row-keep"), "archive/projects/pack/keep.md");
  const after = memberRules(store);
  assert.equal(effectiveVisibility(pathOf(store, "row-keep"), after.rules, after.overrides), "team");
  assert.equal(effectiveVisibility(pathOf(store, "row-priv"), after.rules, after.overrides), "private");
  assert.equal(effectiveVisibility(pathOf(store, "row-fold"), after.rules, after.overrides), "private");
});

test("an NFC/NFD fold twin stays private and uncounted when its private override moves", async () => {
  const { store } = objectStore([]);
  const KEEP = "0190aaaa-0000-7000-8000-0000000008b1";
  const PRIV = "0190aaaa-0000-7000-8000-0000000008b2";
  const FOLD = "0190aaaa-0000-7000-8000-0000000008b3";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-keep", noteId: KEEP, path: "projects/pack/keep.md", kind: "file", storageKey: "notes/keep.md", etag: "e-k", at: 1 },
    { id: "row-priv", noteId: PRIV, path: "projects/pack/Cafe\u0301.md", kind: "file", storageKey: "notes/nfd.md", etag: "e-n", at: 1 },
    { id: "row-fold", noteId: FOLD, path: "projects/pack/Caf\u00e9.md", kind: "file", storageKey: "notes/nfc.md", etag: "e-c", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-src-pack", kind: "folder", path: "projects/pack", base: "team", grantees: [] },
    { token: KEEP, kind: "file", path: "projects/pack/keep.md", base: "team", grantees: [] },
    { token: PRIV, kind: "file", path: "projects/pack/Cafe\u0301.md", base: "private", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
  ]);
  await push(store, set);
  const before = memberRules(store);
  assert.equal(effectiveVisibility("projects/pack/Caf\u00e9.md", before.rules, before.overrides), "private");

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
  const after = memberRules(store);
  assert.equal(effectiveVisibility(pathOf(store, "row-priv"), after.rules, after.overrides), "private");
  assert.equal(effectiveVisibility(pathOf(store, "row-fold"), after.rules, after.overrides), "private");
});

test("a non-ASCII folder segment fold twin stays private and uncounted when its private override moves", async () => {
  const { store } = objectStore([]);
  const KEEP = "0190aaaa-0000-7000-8000-0000000008c1";
  const PRIV = "0190aaaa-0000-7000-8000-0000000008c2";
  const FOLD = "0190aaaa-0000-7000-8000-0000000008c3";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src-pack", path: "projects/pack", kind: "folder", at: 1 },
    { id: "row-keep", noteId: KEEP, path: "projects/pack/keep.md", kind: "file", storageKey: "notes/keep.md", etag: "e-k", at: 1 },
    { id: "row-sub", path: "projects/pack/S\u00fcb", kind: "folder", at: 1 },
    { id: "row-sub-fold", path: "projects/pack/s\u00fcb", kind: "folder", at: 1 },
    { id: "row-priv", noteId: PRIV, path: "projects/pack/S\u00fcb/\u00c9.md", kind: "file", storageKey: "notes/E.md", etag: "e-E", at: 1 },
    { id: "row-fold", noteId: FOLD, path: "projects/pack/s\u00fcb/\u00e9.md", kind: "file", storageKey: "notes/e.md", etag: "e-e", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-arch-pack", path: "archive/projects/pack", kind: "folder", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: "row-src-pack", kind: "folder", path: "projects/pack", base: "team", grantees: [] },
    { token: KEEP, kind: "file", path: "projects/pack/keep.md", base: "team", grantees: [] },
    { token: "row-sub", kind: "folder", path: "projects/pack/S\u00fcb", base: "team", grantees: [] },
    { token: "row-sub-fold", kind: "folder", path: "projects/pack/s\u00fcb", base: "team", grantees: [] },
    { token: PRIV, kind: "file", path: "projects/pack/S\u00fcb/\u00c9.md", base: "private", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
  ]);
  await push(store, set);
  const before = memberRules(store);
  assert.equal(effectiveVisibility("projects/pack/s\u00fcb/\u00e9.md", before.rules, before.overrides), "private");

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
  const after = memberRules(store);
  assert.equal(effectiveVisibility(pathOf(store, "row-priv"), after.rules, after.overrides), "private");
  assert.equal(effectiveVisibility(pathOf(store, "row-fold"), after.rules, after.overrides), "private");
});

test("an archive displacing a private non-ASCII override before its hidden numbered twin leaves the twin private", async () => {
  const { store } = objectStore([]);
  const SRC = "0190aaaa-0000-7000-8000-0000000008d1";
  const TAKEN = "0190aaaa-0000-7000-8000-0000000008d2";
  const PRIV = "0190aaaa-0000-7000-8000-0000000008d3";
  const FOLD = "0190aaaa-0000-7000-8000-0000000008d4";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src", noteId: SRC, path: "projects/\u00e9.md", kind: "file", storageKey: "notes/e.md", etag: "e-e", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-taken", noteId: TAKEN, path: "archive/projects/\u00e9.md", kind: "file", storageKey: "notes/taken.md", etag: "e-t", at: 1 },
    { id: "row-priv", noteId: PRIV, path: "archive/projects/\u00e9 (2).md", kind: "file", storageKey: "notes/p2.md", etag: "e-p2", at: 1 },
    { id: "row-fold", noteId: FOLD, path: "archive/projects/\u00c9 (2).md", kind: "file", storageKey: "notes/f2.md", etag: "e-f2", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: SRC, kind: "file", path: "projects/\u00e9.md", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: TAKEN, kind: "file", path: "archive/projects/\u00e9.md", base: "team", grantees: [] },
    { token: PRIV, kind: "file", path: "archive/projects/\u00e9 (2).md", base: "private", grantees: [] },
  ]);
  await push(store, set);
  const before = memberRules(store);
  assert.equal(effectiveVisibility("archive/projects/\u00c9 (2).md", before.rules, before.overrides), "private");

  const answer = await (await callMove(store, {
    from: "projects/\u00e9.md",
    archive: { root: "archive", roots: ["archive"] },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(pathOf(store, "row-src"), "archive/projects/\u00e9 (2).md");
  const after = memberRules(store);
  assert.equal(effectiveVisibility("archive/projects/\u00e9 (2).md", after.rules, after.overrides), "team");
  assert.equal(effectiveVisibility(pathOf(store, "row-priv"), after.rules, after.overrides), "private");
  assert.equal(effectiveVisibility(pathOf(store, "row-fold"), after.rules, after.overrides), "private");
});

test("a folder row held private only by a folded note override is pinned private and keeps its visible child team", async () => {
  const { store } = objectStore([]);
  const SRC = "0190aaaa-0000-7000-8000-0000000008e1";
  const FOLDER = "0190aaaa-0000-7000-8000-0000000008e2";
  const CHILD = "0190aaaa-0000-7000-8000-0000000008e3";
  const COVER = "0190aaaa-0000-7000-8000-0000000008e4";
  store.rows.put([
    { id: "row-projects", path: "projects", kind: "folder", at: 1 },
    { id: "row-src", noteId: SRC, path: "projects/a.md", kind: "file", storageKey: "notes/a.md", etag: "e-a", at: 1 },
    { id: "row-archive", path: "archive", kind: "folder", role: "archive", at: 1 },
    { id: "row-arch-projects", path: "archive/projects", kind: "folder", at: 1 },
    { id: "row-folder", noteId: FOLDER, path: "archive/projects/a.md", kind: "folder", at: 1 },
    { id: "row-child", noteId: CHILD, path: "archive/projects/a.md/c.md", kind: "file", storageKey: "notes/c.md", etag: "e-c", at: 1 },
    { id: "row-cover", noteId: COVER, path: "archive/projects/A.md", kind: "file", storageKey: "notes/A.md", etag: "e-A", at: 1 },
  ]);
  const set = setOf(5, [
    { token: "row-projects", kind: "folder", path: "projects", base: "team", grantees: [] },
    { token: SRC, kind: "file", path: "projects/a.md", base: "team", grantees: [] },
    { token: "row-archive", kind: "folder", path: "archive", base: "team", grantees: [] },
    { token: "row-arch-projects", kind: "folder", path: "archive/projects", base: "team", grantees: [] },
    { token: FOLDER, kind: "folder", path: "archive/projects/a.md", base: "team", grantees: [] },
    { token: CHILD, kind: "file", path: "archive/projects/a.md/c.md", base: "team", grantees: [] },
    { token: COVER, kind: "file", path: "archive/projects/A.md", base: "private", grantees: [] },
  ]);
  await push(store, set);
  const before = memberRules(store);
  assert.equal(effectiveVisibility("archive/projects/a.md", before.rules, before.overrides), "private");
  assert.equal(effectiveVisibility("archive/projects/a.md/c.md", before.rules, before.overrides), "team");

  const answer = await (await callMove(store, {
    from: "projects/a.md",
    archive: { root: "archive", roots: ["archive"] },
    ...TEAM,
    wholeFolder: true,
    userId: "user_1",
  })).json();

  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(answer.count, 1);
  assert.deepEqual(answer.files.map((file) => file.from), ["projects/a.md"]);
  const after = memberRules(store);
  assert.equal(effectiveVisibility(pathOf(store, "row-folder"), after.rules, after.overrides), "private");
  assert.equal(effectiveVisibility(pathOf(store, "row-child"), after.rules, after.overrides), "team");
  assert.equal(effectiveVisibility(pathOf(store, "row-src"), after.rules, after.overrides), "team");
  assert.equal(effectiveVisibility(pathOf(store, "row-cover"), after.rules, after.overrides), "private");
});
