// Pending plaintext moves preserved through a seal, rule 8 at the linking note's own moves, and move-log lineage/legacy
// rows (`docs/decisions/storage-and-credentials/moved-note-links.md`, SUPA-341). Split from `moveLogSealed.test.mjs`
// to keep each suite under the file length threshold.
import assert from "node:assert/strict";
import test from "node:test";
import { world } from "./moveLinks.helpers.mjs";
import { prepareMoveLog, rowsLineage, rowsPast, updateMoveVis } from "../src/workspaceStore/moveLog.js";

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

test("a row marked legacy by the move-log upgrade keeps its row fields absent, while explicit null stays explicit", async () => {
  const w = await world({ "projects/a/keep.md": "K\n" });
  w.raw.sql.exec("INSERT INTO ws_move_log (seq, src, dst, lost, at, vis, rv, vis_map, legacy) VALUES (900, 'a/t.md', 'b/t.md', 0, 1, NULL, NULL, NULL, 1)");
  w.raw.sql.exec("INSERT INTO ws_move_log (seq, src, dst, lost, at, vis, rv, vis_map, legacy) VALUES (901, 'c/t.md', 'd/t.md', 0, 1, NULL, NULL, NULL, 0)");
  const rows = rowsPast(w.raw.sql, 800);
  const legacy = rows.find((row) => row.seq === 900);
  assert.equal(Object.hasOwn(legacy, "vis"), false);
  assert.equal(Object.hasOwn(legacy, "rv"), false);
  assert.equal(Object.hasOwn(legacy, "visMap"), false);
  const explicit = rows.find((row) => row.seq === 901);
  assert.equal(Object.hasOwn(explicit, "vis"), true);
  assert.equal(explicit.vis, null);
  assert.equal(explicit.visMap, null);
});

test("prepareMoveLog marks pre-visibility log and history rows legacy on upgrade", async () => {
  const w = await world({ "projects/a/keep.md": "K\n" });
  const sql = w.raw.sql;
  for (const table of ["ws_move_log", "ws_move_lost", "ws_move_old", "ws_move_state", "ws_link_notes", "ws_link_state", "ws_move_dirty", "ws_rule_vis"]) {
    sql.exec(`DROP TABLE IF EXISTS ${table}`);
  }
  sql.exec("CREATE TABLE ws_move_state (name TEXT PRIMARY KEY, value INTEGER NOT NULL)");
  sql.exec("CREATE TABLE ws_move_log (seq INTEGER PRIMARY KEY, src TEXT NOT NULL, dst TEXT, lost INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)");
  sql.exec("CREATE TABLE ws_move_old (seq INTEGER PRIMARY KEY, src TEXT NOT NULL, dst TEXT, lost INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL)");
  sql.exec("INSERT INTO ws_move_log (seq, src, dst, lost, at) VALUES (1, 'a/t.md', 'b/t.md', 0, 1)");
  sql.exec("INSERT INTO ws_move_old (seq, src, dst, lost, at) VALUES (0, 'x/t.md', 'y/t.md', 0, 0)");
  prepareMoveLog(sql, { on: true, ledger: [], now: 1 });
  assert.equal(Number(sql.exec("SELECT legacy FROM ws_move_log WHERE seq = 1").toArray()[0].legacy), 1);
  assert.equal(Number(sql.exec("SELECT legacy FROM ws_move_old WHERE seq = 0").toArray()[0].legacy), 1);
  const past = rowsPast(sql, 0).find((row) => row.seq === 1);
  assert.equal(Object.hasOwn(past, "vis"), false);
  sql.exec("INSERT INTO ws_move_log (seq, src, dst, lost, at, vis, rv, vis_map, legacy) VALUES (2, 'c/t.md', 'd/t.md', 0, 1, NULL, NULL, NULL, 0)");
  const explicit = rowsPast(sql, 1).find((row) => row.seq === 2);
  assert.equal(Object.hasOwn(explicit, "vis"), true);
  assert.equal(explicit.vis, null);
});

test("a legacy own move row follows its link, and an explicit-null own move fails closed", async () => {
  for (const [legacy, marks] of [[1, []], [0, ["./k.md"]]]) {
    const w = await world({
      "projects/a/n.md": "[t](./k.md)\n",
      "projects/a/k.md": "K\n",
      "projects/b/keep.md": "B\n",
    });
    const k = w.idAt("projects/a/k.md");
    await w.move("projects/a/n.md", "projects/b/n.md");
    w.raw.sql.exec(
      "UPDATE ws_move_log SET vis = NULL, rv = NULL, vis_map = NULL, legacy = ? WHERE src = ? AND dst = ?",
      legacy, "projects/a/n.md", "projects/b/n.md",
    );
    await w.repair();
    assert.deepEqual(w.marks("projects/b/n.md"), marks, `legacy=${legacy}`);
    if (legacy === 1) assert.deepEqual(w.opens("projects/b/n.md"), [k]);
    else assert.equal(w.textOf(w.idAt("projects/b/n.md")), "[t](./k.md)\n");
  }
});

test("updateMoveVis does not rewrite the retained log when its start number is 0", async () => {
  const w = await world({ "projects/a/n.md": "N\n", "projects/b/keep.md": "B\n" });
  const sql = w.raw.sql;
  sql.exec("INSERT INTO ws_move_log (seq, src, dst, lost, at, vis, rv, vis_map) VALUES (900, 'a/t.md', 'b/t.md', 0, 1, 'private', 3, NULL)");
  updateMoveVis(sql, 0);
  const after = sql.exec("SELECT vis, rv FROM ws_move_log WHERE seq = 900").toArray()[0];
  assert.deepEqual([after.vis, Number(after.rv)], ["private", 3]);
});
