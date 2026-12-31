// A sealed note's links through moves: a note encrypted when it moved is left alone at decryption, and a pinned
// target keeps its identity through repair and expiry (`docs/decisions/storage-and-credentials/moved-note-links.md`,
// SUPA-378, SUPA-341). Split from `moveLog.test.mjs` to keep each suite under the file length threshold.
import assert from "node:assert/strict";
import test from "node:test";
import { world } from "./moveLinks.helpers.mjs";
import { isEncryptedNote } from "../src/encryption/format.js";
import { editOfBytes } from "../src/workspaceStore/noteEdit.js";
import { moveReplay, settleNote } from "../src/moves/linkReplay.js";
import { recordRuleVis, rowsLineage, rowsPast, ruleVisAt } from "../src/workspaceStore/moveLog.js";

const A = "projects/a/n.md";
const ARCHIVED = "archive/projects/a/n.md";
const T = "inbox/t.md";

/** `before` as the object keeps it, in pieces of `each` bytes. Reading it whole is what a long note must not need. */
function storedAs(before, each) {
  const bytes = new TextEncoder().encode(before);
  return { size: bytes.byteLength, pieces: Math.ceil(bytes.byteLength / each), piece: (n) => bytes.slice(n * each, (n + 1) * each), whole: () => assert.fail("read whole") };
}

test("a sealed note, and one that may be, is read whole", () => {
  const bytes = (text) => new TextEncoder().encode(text);
  const [plain, sealed, open] = ["---\ntitle: a\n---\nx", "---\ncontext_encryption: v1\n---\nabc", "---\ntitle: a\nx"];
  assert.equal(isEncryptedNote(sealed), true);
  assert.notEqual(editOfBytes(storedAs(plain, 1_000), bytes(`${plain}y`)), null);
  for (const [before, after] of [[sealed, plain], [plain, sealed], [open, plain], [plain, open], ["", "x"], ["x", ""], ["\ufeffx", "x"], ["x", "\ufeffx"]]) {
    assert.equal(editOfBytes(storedAs(before, 1_000), bytes(after)), null, JSON.stringify([before, after]));
  }
});

test("a note encrypted when it moved and decrypted later has its links left alone, not counted as written then", async () => {
  for (const between of ["nothing", "a repair"]) {
    const w = await world({
      "projects/a/n.md": "[in](./k.md)\n",
      "projects/a/k.md": "K\n",
      "projects/c/k.md": "not the one\n",
      "projects/d/keep.md": "D\n",
    });
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    // An encrypted note has no shared editing history, so it is written straight to the object's notes.
    const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
    await saveText("projects/a/n.md", sealed);
    await w.move("projects/a/n.md", "projects/c/n.md");
    if (between === "a repair") await w.repair();
    // Decrypted later, in the folder it moved to while nobody could read its links.
    await saveText("projects/c/n.md", "[in](./k.md)\n");
    assert.deepEqual(w.marks("projects/c/n.md"), ["./k.md"], `${between}: decrypted links are left alone, not numbered at the decryption`);
    // Moving it again does not point them at whatever stands where they were decrypted.
    await w.move("projects/c/n.md", "projects/d/n.md");
    await w.repair();
    assert.equal(w.textOf(w.idAt("projects/d/n.md")), "[in](./k.md)\n", between);
  }
});

test("a note encrypted when it moved, with the log emptied alone before decryption, has its links left alone too", async () => {
  const w = await world({
    "projects/a/n.md": "[in](./k.md)\n",
    "projects/a/k.md": "K\n",
    "projects/c/k.md": "not the one\n",
    "projects/d/keep.md": "D\n",
  });
  const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
  const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
  await saveText("projects/a/n.md", sealed);
  await w.move("projects/a/n.md", "projects/c/n.md");
  await w.client.links.expire();
  for (let n = 0; n < 40 && w.stats().rows > 0; n += 1) {
    const wake = w.raw.moveLinks.wake();
    if (wake === null) break;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, wake - Date.now())));
    w.raw.moveLinks.run();
  }
  assert.equal(w.stats().rows, 0, "the log emptied alone");
  await saveText("projects/c/n.md", "[in](./k.md)\n");
  assert.deepEqual(w.marks("projects/c/n.md"), ["./k.md"], "decrypted links are left alone, not numbered at the decryption");
  await w.move("projects/c/n.md", "projects/d/n.md");
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/d/n.md")), "[in](./k.md)\n");
});

test("a sealed note re-saved while still sealed after a move is still left alone when decrypted", async () => {
  for (const between of ["nothing", "a repair"]) {
    const w = await world({
      "projects/a/n.md": "[in](./k.md)\n",
      "projects/a/k.md": "K\n",
      "projects/c/k.md": "not the one\n",
      "projects/d/keep.md": "D\n",
    });
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
    await saveText("projects/a/n.md", sealed);
    await w.move("projects/a/n.md", "projects/c/n.md");
    if (between === "a repair") await w.repair();
    // Re-wrapping or re-saving the note while it stays sealed advances its saved number past the move.
    await saveText("projects/c/n.md", sealed.replace("opaque-ciphertext", "rewrapped-ciphertext"));
    await saveText("projects/c/n.md", "[in](./k.md)\n");
    assert.deepEqual(w.marks("projects/c/n.md"), ["./k.md"], `${between}: decrypted links are left alone after the sealed re-save`);
    await w.move("projects/c/n.md", "projects/d/n.md");
    await w.repair();
    assert.equal(w.textOf(w.idAt("projects/d/n.md")), "[in](./k.md)\n", between);
  }
});

test("a note decrypted after a move keeps its leave-alone marks across a later re-encrypt and decrypt", async () => {
  const w = await world({
    "projects/a/n.md": "[in](./k.md)\n",
    "projects/a/k.md": "K\n",
    "projects/c/k.md": "not the one\n",
    "projects/d/keep.md": "D\n",
  });
  const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
  const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
  await saveText("projects/a/n.md", sealed);
  await w.move("projects/a/n.md", "projects/c/n.md");
  await saveText("projects/c/n.md", "[in](./k.md)\n");
  assert.deepEqual(w.marks("projects/c/n.md"), ["./k.md"], "moved-while-sealed links are left alone on decryption");
  // Encrypted again, then decrypted in place: the leave-alone mark stays on the link it named.
  await saveText("projects/c/n.md", sealed);
  await saveText("projects/c/n.md", "[in](./k.md)\n");
  assert.deepEqual(w.marks("projects/c/n.md"), ["./k.md"], "the leave-alone mark survives re-encrypt and decrypt");
  await w.move("projects/c/n.md", "projects/d/n.md");
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/d/n.md")), "[in](./k.md)\n");
});

test("a sealed note moved away and back, or through the trash, while sealed is left alone at decryption", async () => {
  for (const via of ["moved away and back", "trash and restore"]) {
    const w = await world({
      "projects/a/n.md": "[in](./k.md)\n",
      "projects/a/k.md": "K\n",
      "projects/c/k.md": "not the one\n",
      "projects/d/keep.md": "D\n",
    });
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
    await saveText("projects/a/n.md", sealed);
    if (via === "moved away and back") {
      await w.move("projects/a/n.md", "projects/c/n.md");
      await w.move("projects/c/n.md", "projects/a/n.md");
    } else {
      const trashed = await w.trash("projects/a/n.md");
      await w.restore(trashed, "projects/a/n.md");
    }
    await saveText("projects/a/n.md", "[in](./k.md)\n");
    assert.deepEqual(w.marks("projects/a/n.md"), ["./k.md"], `${via}: decrypted links are left alone`);
    await w.move("projects/a/n.md", "projects/d/n.md");
    await w.repair();
    assert.equal(w.textOf(w.idAt("projects/d/n.md")), "[in](./k.md)\n", via);
  }
});

test("a sealed note whose front matter ends past the head read is still decrypted as sealed", async () => {
  const w = await world({
    "projects/a/n.md": "[in](./k.md)\n",
    "projects/a/k.md": "K\n",
    "projects/c/k.md": "not the one\n",
    "projects/d/keep.md": "D\n",
  });
  // Front matter longer than the 65,536-byte head read, so the closing fence is only in the whole note.
  const sealed = `---\ncontext_encryption: v1\n${"x".repeat(66_000)}\n---\n\n\`\`\`context-encrypted\n"opaque-ciphertext"\n\`\`\`\n`;
  const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
  await saveText("projects/a/n.md", sealed);
  await w.move("projects/a/n.md", "projects/c/n.md");
  await saveText("projects/c/n.md", "[in](./k.md)\n");
  assert.deepEqual(w.marks("projects/c/n.md"), ["./k.md"], "large-front-matter sealed links are left alone at decryption");
  await w.move("projects/c/n.md", "projects/d/n.md");
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/d/n.md")), "[in](./k.md)\n");
});

test("a sealed note's held flag 1 survives an encrypted save and leaves only relative links alone at decryption", async () => {
  const w = await world({
    "projects/a/n.md": "[in](./k.md) [root](/projects/a/k.md)\n",
    "projects/a/k.md": "K\n",
    "projects/a/z.md": "Z\n",
    "projects/b/keep.md": "B\n",
  });
  const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
  const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
  const path = "projects/a/n.md";
  const key = w.keyOf(w.idAt(path));
  await w.move("projects/a/z.md", "projects/b/z.md");
  await saveText(path, sealed);
  // What the log's start leaves on a note whose move it cannot place (`prepareMoveLog`).
  w.raw.sql.exec("UPDATE ws_link_notes SET flag = 1 WHERE key = ?", key);
  await saveText(path, sealed.replace("opaque-ciphertext", "rewrapped-ciphertext"));
  assert.equal(Number(w.raw.sql.exec("SELECT flag FROM ws_link_notes WHERE key = ?", key).toArray()[0]?.flag ?? 0), 1, "the sealed save keeps flag 1");
  await saveText(path, "[in](./k.md) [root](/projects/a/k.md)\n");
  assert.equal(Number(w.raw.sql.exec("SELECT flag FROM ws_link_notes WHERE key = ?", key).toArray()[0]?.flag ?? 0), 1, "decryption keeps flag 1");
  assert.deepEqual(w.marks(path), []);
  await w.move(path, "projects/b/n.md");
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/b/n.md")), "[in](./k.md) [root](/projects/a/k.md)\n", "the relative link is left alone");
});

test("a sealed note's held flag 2 survives an encrypted save and leaves every link alone at decryption", async () => {
  const w = await world({
    "projects/a/n.md": "[in](./k.md) [root](/projects/a/k.md)\n",
    "projects/a/k.md": "K\n",
    "projects/a/z.md": "Z\n",
    "projects/b/keep.md": "B\n",
    "projects/c/k.md": "not the one\n",
    "projects/d/keep.md": "D\n",
  });
  const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
  const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
  const path = "projects/a/n.md";
  const key = w.keyOf(w.idAt(path));
  await w.move("projects/a/z.md", "projects/b/z.md");
  await saveText(path, sealed);
  w.raw.sql.exec("UPDATE ws_link_notes SET flag = 2 WHERE key = ?", key);
  await saveText(path, sealed.replace("opaque-ciphertext", "rewrapped-ciphertext"));
  assert.equal(Number(w.raw.sql.exec("SELECT flag FROM ws_link_notes WHERE key = ?", key).toArray()[0]?.flag ?? 0), 2, "the sealed save keeps flag 2");
  await saveText(path, "[in](./k.md) [root](/projects/a/k.md)\n");
  assert.deepEqual(w.marks(path), ["./k.md", "/projects/a/k.md"], "decryption leaves every link alone");
  await w.move(path, "projects/d/n.md");
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/d/n.md")), "[in](./k.md) [root](/projects/a/k.md)\n");
});

test("a note encrypted and decrypted in place, then moved, has its links rewritten", async () => {
  const w = await world({
    "projects/a/n.md": "[in](./k.md)\n",
    "projects/a/k.md": "K\n",
    "projects/b/k.md": "not the one\n",
    "projects/a/z.md": "Z\n",
  });
  const k = w.idAt("projects/a/k.md");
  const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
  const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
  // Log activity on a note of its own, so this note's saves are numbered while it stays where it is.
  await w.move("projects/a/z.md", "projects/c/z.md");
  await saveText("projects/a/n.md", sealed);
  await saveText("projects/a/n.md", "[in](./k.md)\n");
  assert.deepEqual(w.marks("projects/a/n.md"), [], "an in-place decrypt does not leave its links alone");
  // Moved after decrypt: the link follows projects/a/k.md rather than opening projects/b/k.md.
  await w.move("projects/a/n.md", "projects/b/n.md");
  await w.repair();
  assert.deepEqual(w.opens("projects/b/n.md"), [k]);
  assert.notEqual(w.textOf(w.idAt("projects/b/n.md")), "[in](./k.md)\n");
});

test("a note moved while plaintext before it was encrypted is not left alone at decryption", async () => {
  for (const between of ["nothing", "a repair"]) {
    const w = await world({
      "projects/a/n.md": "[in](./k.md)\n",
      "projects/a/k.md": "K\n",
      "projects/c/k.md": "not the one\n",
      "projects/d/keep.md": "D\n",
    });
    const k = w.idAt("projects/a/k.md");
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
    // Both moves happen while the note is plaintext, before any repair.
    await w.move("projects/a/n.md", "projects/c/n.md");
    await w.move("projects/c/n.md", "projects/a/n.md");
    if (between === "a repair") await w.repair();
    await saveText("projects/a/n.md", sealed);
    assert.equal(
      Number(w.raw.sql.exec("SELECT flag FROM ws_link_notes WHERE key = ?", w.keyOf(w.idAt("projects/a/n.md"))).toArray()[0]?.flag ?? 0),
      0,
      `${between}: encrypting a plaintext note does not leave every link alone`,
    );
    await saveText("projects/a/n.md", "[in](./k.md)\n");
    assert.deepEqual(w.marks("projects/a/n.md"), [], `${between}: decryption does not leave links alone for a plaintext move`);
    await w.move("projects/a/n.md", "projects/d/n.md");
    await w.repair();
    assert.equal(w.opens("projects/d/n.md")[0], k, between);
  }
});

test("a root link in a note moved while plaintext and sealed before repair still follows its target", async () => {
  const w = await world({
    "projects/a/n.md": "[root](/projects/a/k.md)\n",
    "projects/a/k.md": "K\n",
    "projects/b/k.md": "not the one\n",
    "projects/c/keep.md": "C\n",
    "projects/d/keep.md": "D\n",
  });
  const k = w.idAt("projects/a/k.md");
  const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
  const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
  await w.move("projects/a/n.md", "projects/c/n.md");
  await saveText("projects/c/n.md", sealed);
  const key = w.keyOf(w.idAt("projects/c/n.md"));
  assert.equal(Number(w.raw.sql.exec("SELECT flag FROM ws_link_notes WHERE key = ?", key).toArray()[0]?.flag ?? 0), 0, "no flag 2 for a plaintext move");
  await saveText("projects/c/n.md", "[root](/projects/a/k.md)\n");
  assert.deepEqual(w.marks("projects/c/n.md"), [], "the root link is not left alone at decryption");
  await w.move("projects/a/k.md", "projects/b/moved-k.md");
  await w.repair();
  assert.deepEqual(w.opens("projects/c/n.md"), [k]);
});

test("a sealed note waiting only for a target's trash and restore is not left alone at decryption", async () => {
  for (const touch of ["a repair", "the sweep"]) {
    const w = await world({ [A]: "[out](../../inbox/t.md) [in](./k.md)\n", "projects/a/k.md": "k\n", [T]: "t\n" });
    const k = w.idAt("projects/a/k.md");
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
    // The target is trashed and a repair pins the link to it; then the note is sealed and the target restored.
    const trashed = await w.trash(T);
    await w.repair();
    await saveText(A, sealed);
    await w.restore(trashed, T);
    if (touch === "a repair") await w.repair();
    else {
      await w.client.links.expire();
      for (let n = 0; n < 20 && w.stats().rows > 0; n += 1) (await new Promise((resolve) => setTimeout(resolve, 260)), w.raw.moveLinks.run());
    }
    await saveText(A, "[out](../../inbox/t.md) [in](./k.md)\n");
    assert.deepEqual(w.marks(A), [], `${touch}: the note itself did not move while sealed, so no link is left alone`);
    // A later move of the note follows its own relative link.
    await w.move("projects/a", "archive/projects/a");
    await w.repair();
    assert.equal(w.opens(ARCHIVED)[1], k, touch);
  }
});

test("a sealed note's pinned target restored elsewhere keeps its identity through repair and expiry", async () => {
  for (const touch of ["a repair", "the sweep"]) {
    const w = await world({ [A]: "[out](../../inbox/t.md)\n", "projects/a/k.md": "k\n", [T]: "target\n", "restored/keep.md": "keep\n" }, { rules: { restored: "team" } });
    const target = w.idAt(T);
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
    // The target is trashed and a repair pins the link to the trash; then the note is sealed, the target restored and
    // moved to another path, and another note takes the old path.
    const trashed = await w.trash(T);
    await w.repair();
    await saveText(A, sealed);
    await w.restore(trashed, T);
    await w.move(T, "restored/t.md");
    await w.add(T, "another\n");
    if (touch === "a repair") await w.repair();
    else {
      await w.client.links.expire();
      for (let n = 0; n < 20 && w.stats().rows > 0; n += 1) (await new Promise((resolve) => setTimeout(resolve, 260)), w.raw.moveLinks.run());
    }
    await saveText(A, "[out](../../inbox/t.md)\n");
    // Decryption itself rewrites the pinned link to where its target went, not the note at the old path.
    assert.equal(w.opens(A)[0], target, `${touch}: immediately after decryption`);
    assert.notEqual(w.opens(A)[0], w.idAt(T), touch);
    // And a later move of the target is followed too.
    await w.move("restored/t.md", "restored/u.md");
    await w.repair();
    assert.equal(w.opens(A)[0], target, touch);
  }
});

test("a sealed note's pinned target that was private when it moved stays left alone after its owner opens it", async () => {
  const w = await world({ [A]: "[out](../../inbox/t.md)\n", "projects/a/k.md": "k\n", [T]: "target\n", "private/keep.md": "p\n" }, { rules: { private: "private" } });
  const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
  const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
  const trashed = await w.trash(T);
  await w.repair();
  await saveText(A, sealed);
  await w.restore(trashed, T);
  await w.move(T, "private/t.md");
  await w.client.links.expire();
  for (let n = 0; n < 20 && w.stats().rows > 0; n += 1) (await new Promise((resolve) => setTimeout(resolve, 260)), w.raw.moveLinks.run());
  // Its owner opens the private folder to the team only after the target moved behind it.
  await w.setRules({ projects: "team", inbox: "team", archive: "team", private: "team" });
  await saveText(A, "[out](../../inbox/t.md)\n");
  await w.move("private/t.md", "private/u.md");
  await w.repair();
  assert.equal(w.textOf(w.idAt(A)), "[out](../../inbox/t.md)\n");
});

test("a sealed note's pinned target moved while private stays left alone when its owner opens it before the judge runs", async () => {
  for (const touch of ["a repair", "the sweep"]) {
    const w = await world({ [A]: "[out](../../inbox/t.md)\n", "projects/a/k.md": "k\n", [T]: "target\n", "private/keep.md": "p\n" }, { rules: { private: "private" } });
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
    const trashed = await w.trash(T);
    await w.repair();
    await saveText(A, sealed);
    await w.restore(trashed, T);
    await w.move(T, "private/t.md");
    // Opened before any repair or sweep has judged the move (rule 8: opened only after such a move, stay as they are).
    await w.setRules({ projects: "team", inbox: "team", archive: "team", private: "team" });
    if (touch === "a repair") await w.repair();
    else {
      await w.client.links.expire();
      for (let n = 0; n < 20 && w.stats().rows > 0; n += 1) (await new Promise((resolve) => setTimeout(resolve, 260)), w.raw.moveLinks.run());
    }
    await saveText(A, "[out](../../inbox/t.md)\n");
    await w.move("private/t.md", "private/u.md");
    await w.repair();
    assert.equal(w.textOf(w.idAt(A)), "[out](../../inbox/t.md)\n", touch);
  }
});


test("a move made while the target was still private does not follow it after a later opening", async () => {
  const w = await world({ [A]: "[k](./k.md)\n", "projects/a/k.md": "k\n", [T]: "t\n", "private/keep.md": "p\n" }, { rules: { private: "private" } });
  // K moves behind a private folder, an unrelated access change bumps the rules version, X moves while K is still
  // private, and only then does the owner open the folder to the team.
  await w.move("projects/a/k.md", "private/k.md");
  await w.setRules({ projects: "team", inbox: "team", archive: "team", private: "private" }, 6);
  await w.move(A, "projects/b/x.md");
  await w.setRules({ projects: "team", inbox: "team", archive: "team", private: "team" }, 7);
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/b/x.md")), "[k](./k.md)\n");
});

test("a target private only by default rules stays left alone when its owner opens it later", async () => {
  const w = await world({ [A]: "[k](/secret/k.md)\n", "secret/k.md": "k\n", [T]: "t\n" });
  // secret is private by default (no folder rule); X moves while it is private, then the owner opens it.
  await w.move(A, "projects/b/x.md");
  await w.setRules({ projects: "team", inbox: "team", archive: "team", secret: "team" }, 6);
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/b/x.md")), "[k](/secret/k.md)\n");
  assert.ok(w.marks("projects/b/x.md").includes("/secret/k.md"));
});

test("a target moved private after the linking note moved stays left alone after opening", async () => {
  const w = await world({ [A]: "[k](./k.md)\n", "projects/a/k.md": "k\n", [T]: "t\n", "private/keep.md": "p\n" }, { rules: { private: "private" } });
  await w.move(A, "projects/b/x.md");
  await w.move("projects/a/k.md", "private/k.md");
  await w.setRules({ projects: "team", inbox: "team", archive: "team", private: "team" }, 6);
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/b/x.md")), "[k](./k.md)\n");
  assert.ok(w.marks("projects/b/x.md").includes("./k.md"));
});

test("rule history records the latest token visibility change and wider folder children", async () => {
  const w = await world({ "vault/t.md": "T\n", "projects/a/n.md": "[t](/vault/t.md)\n" }, { rules: { vault: "private" } });
  const sql = w.raw.sql;
  recordRuleVis(sql, { folders: [{ prefix: "vault", visibility: "@#token-a" }], notes: [] }, { folders: [{ prefix: "vault", visibility: "@#token-b" }], notes: [], accessVersion: 6 });
  assert.deepEqual(ruleVisAt(sql, "vault/t.md", 6), { vis: "@#token-b", rv: 6 });
  const held = {
    folders: [
      { prefix: "projects", visibility: "team" },
      { prefix: "inbox", visibility: "team" },
      { prefix: "archive", visibility: "team" },
      { prefix: "vault", visibility: "private" },
      { prefix: "archive2", visibility: "private" },
    ],
    notes: [{ path: "archive2/t.md", visibility: "team" }],
    accessVersion: 7,
  };
  w.raw.rows.putRules(held, "member");
  await w.push([["vault", "archive2"]]);
  const row = sql.exec("SELECT vis, vis_map FROM ws_move_log WHERE src = 'vault' AND dst = 'archive2' ORDER BY seq DESC LIMIT 1").toArray()[0];
  assert.equal(row.vis, "private");
  assert.equal(JSON.parse(row.vis_map)["t.md"], "team");
});

test("a lost own move row leaves a pinned link alone", () => {
  const rows = [
    { seq: 1, from: "a/x.md", to: "b/x.md", lost: true, vis: "team", rv: 5 },
    { seq: 2, from: "inbox/t.md", to: "private/t.md", lost: false, vis: "private", rv: 5 },
  ];
  const record = { saved: 0, flag: 0, links: new Map([["i/inbox/t.md", { since: 0, pin: "inbox/t.md" }]]) };
  const settled = settleNote({ place: "b/x.md", note: record, text: "[t](/inbox/t.md)\n", replay: moveReplay(rows), tip: 2, live: () => true, reaches: () => true });
  assert.deepEqual(settled.record.links.get("i/inbox/t.md"), { mark: true });
});

test("a trash pin carries when the target moved before and the note moves while it is trashed", () => {
  const rows = [
    { seq: 1, from: "inbox/t.md", to: "private/t.md", lost: false, vis: "private", rv: 5 },
    { seq: 2, from: "private/t.md", to: ".context/trash/s/private/t.md", lost: false, vis: null, rv: null },
    { seq: 3, from: "a/x.md", to: "b/x.md", lost: false, vis: "team", rv: 6 },
  ];
  const record = { saved: 0, flag: 0, links: new Map() };
  const reaches = (path, seen) => path !== ".context/trash/s/private/t.md" && (seen !== "private" || path === "private/t.md");
  // A rule lookup that answers nothing for the early path keeps the carried visibility: the check at the pre-trash
  // path is what decides, where earlier code checked the trash path itself and marked the link instead of carrying it.
  const settled = settleNote({ place: "b/x.md", note: record, text: "[t](/inbox/t.md)\n", replay: moveReplay(rows), tip: 3, live: () => true, reaches, rulesVersion: 6, ruleAt: () => ({ vis: "private", rv: 5 }) });
  const state = settled.record.links.get("i/inbox/t.md");
  assert.equal(state.pin, ".context/trash/s/private/t.md");
});

test("a pending move row settles on its companion rules push and later pushes leave it alone", async () => {
  const w = await world({ "projects/a/n.md": "[t](/vault/t.md)\n", "vault/t.md": "T\n" }, { rules: { vault: "private" } });
  const sql = w.raw.sql;
  // A rows push under the held rules (projects team, vault private) that names the rules version its companion push carries.
  await w.push([["projects/a/n.md", "projects/c/n.md"]], { op: "ws.rows.put", rulesVersion: 6 });
  const rowOf = () => sql.exec("SELECT vis, rv FROM ws_move_log WHERE src = 'projects/a/n.md' ORDER BY seq DESC LIMIT 1").toArray()[0];
  let row = rowOf();
  assert.deepEqual([row.vis, Number(row.rv)], ["team", 5]);
  assert.equal(Number(sql.exec("SELECT COUNT(*) AS n FROM ws_move_dirty").toArray()[0].n), 1);
  // Its companion push keeps every held folder: only vault opens (a widening that does not touch the row's destination).
  w.raw.rows.putRules({
    folders: [
      { prefix: "projects", visibility: "team" },
      { prefix: "inbox", visibility: "team" },
      { prefix: "archive", visibility: "team" },
      { prefix: "vault", visibility: "team" },
      { prefix: "tex/groups", visibility: "@#sealed-chats" },
    ],
    notes: [],
    accessVersion: 6,
  }, "member");
  row = rowOf();
  assert.deepEqual([row.vis, Number(row.rv)], ["team", 6]);
  assert.equal(Number(sql.exec("SELECT COUNT(*) AS n FROM ws_move_dirty").toArray()[0].n), 0);
  // A later, unrelated rules push leaves the settled row untouched.
  w.raw.rows.putRules({
    folders: [
      { prefix: "projects", visibility: "private" },
      { prefix: "inbox", visibility: "team" },
      { prefix: "archive", visibility: "team" },
      { prefix: "vault", visibility: "team" },
      { prefix: "tex/groups", visibility: "@#sealed-chats" },
    ],
    notes: [],
    accessVersion: 7,
  }, "member");
  row = rowOf();
  assert.deepEqual([row.vis, Number(row.rv)], ["team", 6]);
});

test("a dirty row's companion rules push narrows it, and never widens it", async () => {
  for (const narrower of [true, false]) {
    const w = await world({ "projects/a/n.md": "[t](/inbox/t.md)\n", "inbox/t.md": "T\n", "vault/keep.md": "K\n" }, { rules: { vault: "team" } });
    const sql = w.raw.sql;
    // The move into vault is logged under the held rules (vault team, version 5) with the companion rules version 6.
    await w.push([["inbox/t.md", "vault/t.md"]], { op: "ws.rows.put", rulesVersion: 6 });
    // Companion rules push at version 6: narrowing when vault closes, widening when vault opens.
    w.raw.rows.putRules({
      folders: [
        { prefix: "projects", visibility: "team" },
        { prefix: "inbox", visibility: "team" },
        { prefix: "archive", visibility: "team" },
        { prefix: "vault", visibility: narrower ? "private" : "team" },
        { prefix: "tex/groups", visibility: "@#sealed-chats" },
      ],
      notes: [],
      accessVersion: 6,
    }, "member");
    const row = sql.exec("SELECT vis, rv FROM ws_move_log WHERE src = 'inbox/t.md' AND dst = 'vault/t.md'").toArray()[0];
    assert.deepEqual([row.vis, Number(row.rv)], [narrower ? "private" : "team", 6], narrower ? "narrowing" : "same");
    assert.equal(Number(sql.exec("SELECT COUNT(*) AS n FROM ws_move_dirty").toArray()[0].n), 0);
  }
});

test("a widening rules push after a rows-only move push never widens the move row or its rule-8 poison", async () => {
  for (const op of ["ws.rows.put", "ws.rows.snapshot"]) {
    const w = await world({ "projects/a/n.md": "[t](/inbox/t.md)\n", "inbox/t.md": "T\n", "vault/keep.md": "K\n" }, { rules: { vault: "private" } });
    const sql = w.raw.sql;
    const push = op === "ws.rows.put"
      ? { op }
      : { op, mode: "merge", last: true, epoch: "push-1" };
    await w.push([["inbox/t.md", "vault/t.md"]], push);
    const rowOf = () => sql.exec("SELECT seq, vis, rv FROM ws_move_log WHERE src = 'inbox/t.md' AND dst = 'vault/t.md' ORDER BY seq DESC LIMIT 1").toArray()[0];
    let row = rowOf();
    assert.deepEqual([row.vis, Number(row.rv)], ["private", 5], `${op}: logged under the held rules`);
    // An unrelated, later member-rules push opens vault to the team: it is not the companion of the rows push.
    await w.setRules({ projects: "team", inbox: "team", archive: "team", vault: "team" }, 6);
    row = rowOf();
    assert.deepEqual([row.vis, Number(row.rv)], ["private", 5], `${op}: a later widening push never widens or re-versions the row`);
    assert.equal(Number(sql.exec("SELECT COUNT(*) AS n FROM ws_move_dirty").toArray()[0].n), 0, `${op}: pending row settled without widening`);
    await w.repair();
    assert.equal(w.textOf(w.idAt("projects/a/n.md")), "[t](/inbox/t.md)\n", `${op}: the link stays as written (rule 8)`);
    assert.ok(w.marks("projects/a/n.md").includes("/inbox/t.md"), `${op}: the link is left alone`);
  }
});

test("a companion rules push that opens the target never widens a dirty row's recorded visibility", async () => {
  const w = await world({ "projects/a/n.md": "[t](/inbox/t.md)\n", "inbox/t.md": "T\n", "vault/keep.md": "K\n" }, { rules: { vault: "private" } });
  const sql = w.raw.sql;
  // Rows push and its rules companion (version 6) both belong to the same round; the row is logged while vault is
  // still private in the held rules, and the companion push opens vault.
  await w.push([["inbox/t.md", "vault/t.md"]], { op: "ws.rows.put", rulesVersion: 6 });
  await w.setRules({ projects: "team", inbox: "team", archive: "team", vault: "team" }, 6);
  const row = sql.exec("SELECT vis, rv FROM ws_move_log WHERE src = 'inbox/t.md' AND dst = 'vault/t.md' ORDER BY seq DESC LIMIT 1").toArray()[0];
  assert.deepEqual([row.vis, Number(row.rv)], ["private", 6], "the companion version settles rv, visibility only narrows");
  assert.equal(Number(sql.exec("SELECT COUNT(*) AS n FROM ws_move_dirty").toArray()[0].n), 0);
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/a/n.md")), "[t](/inbox/t.md)\n");
});

test("rule history keeps the event before the oldest retained move so rule 8 judges the linking note's move", async () => {
  const w = await world({ "projects/a/n.md": "[t](/b/t.md)\n", "projects/c/keep.md": "C\n", "b/t.md": "T\n", "d/keep.md": "D\n" }, { rules: { b: "team", d: "team" } });
  const sql = w.raw.sql;
  const held = (version, notes) => ({
    folders: [
      { prefix: "projects", visibility: "team" },
      { prefix: "inbox", visibility: "team" },
      { prefix: "archive", visibility: "team" },
      { prefix: "b", visibility: "team" },
      { prefix: "d", visibility: "team" },
      { prefix: "tex/groups", visibility: "@#sealed-chats" },
    ],
    notes,
    accessVersion: version,
  });
  w.raw.rows.putRules(held(6, [{ path: "b/t.md", visibility: "private" }]), "member");
  w.raw.rows.putRules(held(7, [{ path: "b/t.md", visibility: "private" }]), "member");
  // The linking note moves at rv 7 while the target is private by its note override.
  await w.push([["projects/a/n.md", "projects/c/n.md"]], { op: "ws.rows.put", rulesVersion: 7 });
  // The override is removed at rv 8: the rv 6 event must survive the prune, since a retained move row (rv 7) needs it.
  w.raw.rows.putRules(held(8, []), "member");
  assert.deepEqual(ruleVisAt(sql, "b/t.md", 7), { vis: "private", rv: 6 });
  w.raw.rows.putRules(held(9, []), "member");
  await w.push([["b/t.md", "d/t.md"]], { op: "ws.rows.put", rulesVersion: 9 });
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/c/n.md")), "[t](/b/t.md)\n");
  assert.ok(w.marks("projects/c/n.md").includes("/b/t.md"));
});

test("a dirty row from an old control-plane push narrows on the companion rules push and never widens", async () => {
  const w = await world({ "projects/a/n.md": "[t](/inbox/t.md)\n", "inbox/t.md": "T\n", "vault/keep.md": "K\n" }, { rules: { vault: "team" } });
  const sql = w.raw.sql;
  // Old control plane: a snapshot merge with no rulesVersion, logged under the held rules (vault team).
  await w.push([["inbox/t.md", "vault/t.md"]], { op: "ws.rows.snapshot", mode: "merge", last: true, epoch: "old-cp" });
  const rowOf = () => sql.exec("SELECT vis, rv FROM ws_move_log WHERE src = 'inbox/t.md' AND dst = 'vault/t.md' ORDER BY seq DESC LIMIT 1").toArray()[0];
  assert.deepEqual([rowOf().vis, Number(rowOf().rv)], ["team", 5]);
  await w.setRules({ projects: "team", inbox: "team", archive: "team", vault: "private" }, 6);
  assert.deepEqual([rowOf().vis, Number(rowOf().rv)], ["private", 6], "the companion narrows instead of being dropped");
  assert.equal(Number(sql.exec("SELECT COUNT(*) AS n FROM ws_move_dirty").toArray()[0].n), 0);
  await w.setRules({ projects: "team", inbox: "team", archive: "team", vault: "team" }, 7);
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/a/n.md")), "[t](/inbox/t.md)\n");
  assert.ok(w.marks("projects/a/n.md").includes("/inbox/t.md"));
});

test("a dirty row whose companion rules version was skipped still narrows on a later rules push", async () => {
  const w = await world({ "projects/a/n.md": "[t](/inbox/t.md)\n", "inbox/t.md": "T\n", "vault/keep.md": "K\n" }, { rules: { vault: "team" } });
  const sql = w.raw.sql;
  await w.push([["inbox/t.md", "vault/t.md"]], { op: "ws.rows.put", rulesVersion: 6 });
  const rowOf = () => sql.exec("SELECT vis, rv FROM ws_move_log WHERE src = 'inbox/t.md' AND dst = 'vault/t.md' ORDER BY seq DESC LIMIT 1").toArray()[0];
  // Companion v6 was skipped (e.g. the object's minted guard); the next rules push is v7 and narrows vault.
  await w.setRules({ projects: "team", inbox: "team", archive: "team", vault: "private" }, 7);
  assert.deepEqual([rowOf().vis, Number(rowOf().rv)], ["private", 7]);
  assert.equal(Number(sql.exec("SELECT COUNT(*) AS n FROM ws_move_dirty").toArray()[0].n), 0);
  await w.setRules({ projects: "team", inbox: "team", archive: "team", vault: "team" }, 8);
  await w.repair();
  assert.equal(w.textOf(w.idAt("projects/a/n.md")), "[t](/inbox/t.md)\n");
});

test("a names page returns only rows on the note's lineage, and marks a cut", async () => {
  const w = await world({ "projects/a/n.md": "[[t]]\n", "inbox/t.md": "T\n", "other/x.md": "X\n", "other/y.md": "Y\n" });
  await w.push([["inbox/t.md", "projects/a/t.md"]], { op: "ws.rows.put" });
  await w.push([["other/x.md", "other/z.md"]], { op: "ws.rows.put" });
  const page = w.raw.moveLinks.sweep.waiting({ of: ["projects/a/n.md"], lineage: ["projects/a/t.md"] });
  const seqs = page.rows.map((row) => row.seq);
  assert.equal(seqs.length, 1, "only the target's row, not the unrelated move");
  assert.equal(page.rows[0].from, "inbox/t.md");
  // A walk cut at its row cap says so instead of passing off a shortened history as the whole one.
  const sql = w.raw.sql;
  for (let at = 1; at <= 510; at += 1) {
    sql.exec("INSERT INTO ws_move_log (seq, src, dst, lost, at, vis, rv) VALUES (?, ?, ?, 0, 1, 'team', 5)", 100 + at, `q/p${at - 1}.md`, `q/p${at}.md`);
  }
  const cut = w.raw.moveLinks.sweep.waiting({ of: ["projects/a/n.md"], lineage: ["q/p510.md"] });
  assert.equal(cut.rowsCut, true);
  assert.equal(cut.rows.length, 500);
});

test("a note moved while plaintext to another folder and sealed before repair keeps its relative link on the old folder", async () => {
  for (const between of ["nothing", "a repair"]) {
    const w = await world({
      "projects/a/n.md": "[in](./k.md)\n",
      "projects/a/k.md": "K\n",
      "projects/c/k.md": "not the one\n",
      "projects/c/keep.md": "C\n",
      "projects/d/keep.md": "D\n",
    });
    const k = w.idAt("projects/a/k.md");
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
    await w.move("projects/a/n.md", "projects/c/n.md");
    await saveText("projects/c/n.md", sealed);
    if (between === "a repair") await w.repair();
    await saveText("projects/c/n.md", "[in](./k.md)\n");
    assert.deepEqual(w.opens("projects/c/n.md"), [k], `${between}: decryption follows the move it made while plaintext`);
    await w.repair();
    assert.deepEqual(w.opens("projects/c/n.md"), [k], `${between}: and stays on the old folder's note`);
  }
});

test("a pending dirty row still narrows after the log is emptied into history", async () => {
  const w = await world({ "projects/a/n.md": "[t](/inbox/t.md)\n", "inbox/t.md": "T\n", "vault/keep.md": "K\n" }, { rules: { vault: "team" } });
  const sql = w.raw.sql;
  await w.push([["inbox/t.md", "vault/t.md"]], { op: "ws.rows.put", rulesVersion: 6 });
  // Empty the log alone (as a sweep/repair can before the companion rules push arrives): the row moves to history.
  await w.client.links.expire();
  for (let n = 0; n < 40 && w.stats().rows > 0; n += 1) {
    const wake = w.raw.moveLinks.wake();
    if (wake === null) break;
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, wake - Date.now())));
    w.raw.moveLinks.run();
  }
  assert.equal(w.stats().rows, 0, "the log emptied");
  const oldRow = () => sql.exec("SELECT vis, rv FROM ws_move_old WHERE src = 'inbox/t.md' AND dst = 'vault/t.md'").toArray()[0];
  assert.deepEqual([oldRow().vis, Number(oldRow().rv)], ["team", 5]);
  assert.equal(Number(sql.exec("SELECT COUNT(*) AS n FROM ws_move_dirty").toArray()[0].n), 1, "the dirty mark survives the empty");
  await w.setRules({ projects: "team", inbox: "team", archive: "team", vault: "private" }, 6);
  assert.deepEqual([oldRow().vis, Number(oldRow().rv)], ["private", 6], "the companion narrows the emptied-history row");
  assert.equal(Number(sql.exec("SELECT COUNT(*) AS n FROM ws_move_dirty").toArray()[0].n), 0);
});

test("a target that moved while the note was plaintext and sealed before repair is followed after decryption", async () => {
  for (const between of ["nothing", "a repair"]) {
    const w = await world({
      "projects/a/n.md": "[t](./k.md)\n",
      "projects/a/k.md": "K\n",
      "projects/b/keep.md": "B\n",
    });
    const k = w.idAt("projects/a/k.md");
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
    await w.move("projects/a/k.md", "projects/b/moved-k.md");
    await saveText("projects/a/n.md", sealed);
    if (between === "a repair") await w.repair();
    await saveText("projects/a/n.md", "[t](./k.md)\n");
    assert.deepEqual(w.opens("projects/a/n.md"), [k], `${between}: follows the target's pending move, not a deleted path or a new note`);
  }
});

test("a link added after a plaintext move and sealed before repair keeps its own place at decryption", async () => {
  for (const between of ["nothing", "a repair"]) {
    const w = await world({
      "projects/a/n.md": "[old](./k.md)\n",
      "projects/a/k.md": "K\n",
      "projects/a/j.md": "J\n",
      "projects/c/k.md": "not the one\n",
      "projects/c/j.md": "new one\n",
      "projects/c/keep.md": "C\n",
    });
    const k = w.idAt("projects/a/k.md");
    const j = w.idAt("projects/c/j.md");
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
    await w.move("projects/a/n.md", "projects/c/n.md");
    await w.save("projects/c/n.md", "[old](./k.md) [new](./j.md)\n");
    await saveText("projects/c/n.md", sealed);
    if (between === "a repair") await w.repair();
    await saveText("projects/c/n.md", "[old](./k.md) [new](./j.md)\n");
    assert.deepEqual(w.opens("projects/c/n.md"), [k, j], `${between}: each link keeps the place it was written from`);
  }
});

test("a pending seal keeps rule 8 at the linking note's own move through a repair or the sweep", async () => {
  for (const between of ["nothing", "a repair", "the sweep"]) {
    const w = await world({
      "projects/a/n.md": "[in](./k.md)\n",
      "projects/a/k.md": "K\n",
      "projects/c/keep.md": "C\n",
      "projects/z/keep.md": "Z\n",
    }, { rules: { "projects/a": "private", "projects/c": "team", "projects/z": "team" } });
    const sealed = "---\ncontext_encryption: v1\n---\n\n```context-encrypted\n\"opaque-ciphertext\"\n```\n";
    const saveText = async (path, text) => await w.raw.objects.put(w.keyOf(w.idAt(path)), text);
    await w.move("projects/a/n.md", "projects/c/n.md");
    const openVersion = Number(w.raw.rows.rules("member")?.accessVersion ?? 0) + 1;
    await w.setRules({ projects: "team", inbox: "team", archive: "team", "projects/a": "team", "projects/c": "team", "projects/z": "team" }, openVersion);
    await w.move("projects/a/k.md", "projects/z/k.md");
    await saveText("projects/c/n.md", sealed);
    if (between === "a repair") await w.repair();
    else if (between === "the sweep") {
      await w.client.links.expire();
      for (let n = 0; n < 20 && w.stats().rows > 0; n += 1) (await new Promise((resolve) => setTimeout(resolve, 260)), w.raw.moveLinks.run());
    }
    await saveText("projects/c/n.md", "[in](./k.md)\n");
    assert.deepEqual(w.marks("projects/c/n.md"), ["./k.md"], `${between}: target private at the linking note's move stays marked`);
    assert.equal(w.textOf(w.idAt("projects/c/n.md")), "[in](./k.md)\n", between);
  }
});

test("rows lineage walks forward through a path's later moves", async () => {
  const w = await world({ "a/x.md": "X\n", "b/keep.md": "B\n", "c/keep.md": "C\n" });
  await w.move("a/x.md", "b/y.md");
  await w.move("b/y.md", "c/z.md");
  const lineage = rowsLineage(w.raw.sql, ["a/x.md"]);
  assert.deepEqual(lineage.rows.map((row) => row.to), ["b/y.md", "c/z.md"]);
});

test("a row marked legacy by the move-log upgrade keeps its row fields absent for replay", async () => {
  const w = await world({ "projects/a/keep.md": "K\n" });
  w.raw.sql.exec("INSERT INTO ws_move_log (seq, src, dst, lost, at, vis, rv, vis_map, legacy) VALUES (900, 'a/t.md', 'b/t.md', 0, 1, NULL, NULL, NULL, 1)");
  const [legacy] = rowsPast(w.raw.sql, 800).filter((row) => row.seq === 900);
  assert.equal(Object.hasOwn(legacy, "vis"), false);
  assert.equal(Object.hasOwn(legacy, "visMap"), false);
  const [explicit] = rowsPast(w.raw.sql, 800).filter((row) => row.seq === 900);
  assert.equal(explicit.vis, undefined);
});
