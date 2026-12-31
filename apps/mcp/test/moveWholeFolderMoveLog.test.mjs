// Whole-folder moves with the move log on (`CONTEXT_MOVE_LOG=on`): a hidden row carried by an archive merge logs the
// visibility its destination has after the rules settle, so a link to its old name is never followed to its hidden
// destination after the destination later opens (rule 8, `docs/decisions/storage-and-credentials/moved-note-links.md`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { world } from "./moveLinks.helpers.mjs";

test("a hidden carried note logs its settled private visibility and a visible link is not rewritten to its destination", async () => {
  const w = await world({
    "projects/pack/a.md": "a",
    "projects/pack/hidden.md": "secret text",
    "archive/projects/pack/hidden.md": "taken",
    "projects/link.md": "[s](./pack/hidden.md)",
  });
  const hiddenId = w.idAt("projects/pack/hidden.md");
  const linkId = w.idAt("projects/link.md");
  const set = await w.client.write.access({ path: "projects/pack/hidden.md", base: "private", actor: { role: "owner", userId: "u1" } });
  assert.equal(set.ok, true, JSON.stringify(set));
  w.mirrored();

  const answer = await w.client.write.move({
    from: "projects/pack",
    archive: { root: "archive", roots: ["archive"], merge: true },
    scope: "team",
    groups: [],
    userId: null,
    wholeFolder: true,
  });
  assert.equal(answer.ok, true, JSON.stringify(answer));
  assert.equal(w.pathOf(hiddenId), "archive/projects/pack/hidden (2).md");
  w.mirrored();

  const carried = w.raw.sql.exec("SELECT seq, src, dst, vis FROM ws_move_log WHERE dst = ?", "archive/projects/pack/hidden (2).md").toArray();
  assert.equal(carried.length, 1);
  assert.equal(carried[0].vis, "private");

  // The destination later opens to the team; the visible note's link still must not follow the hidden move.
  const opened = await w.client.write.access({ path: "archive/projects/pack/hidden (2).md", base: "team", actor: { role: "owner", userId: "u1" } });
  assert.equal(opened.ok, true, JSON.stringify(opened));
  w.mirrored();
  await w.repair();
  assert.equal(w.textOf(linkId), "[s](./pack/hidden.md)");
  assert.deepEqual(w.marks("projects/link.md"), ["./pack/hidden.md"]);
});
