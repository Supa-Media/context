// Pending plaintext moves preserved through a seal, rule 8 at the linking note's own moves, and move-log lineage/legacy
// rows (`docs/decisions/storage-and-credentials/moved-note-links.md`, SUPA-341). Split from `moveLogSealed.test.mjs`
// to keep each suite under the file length threshold.
import assert from "node:assert/strict";
import test from "node:test";
import { world } from "./moveLinks.helpers.mjs";
import { rowsLineage, rowsPast } from "../src/workspaceStore/moveLog.js";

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
