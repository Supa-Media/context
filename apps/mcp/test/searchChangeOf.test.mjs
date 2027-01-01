// What a recorded change tells the searches behind the response (`searchChangeOf`, `src/activity/record.js`).
import test from "node:test";
import assert from "node:assert/strict";
import { searchChangeOf } from "../src/activity/record.js";

test("which changes are followed, and which their writer already projected", () => {
  assert.equal(searchChangeOf("update_note", ["a.md"], {}).follow, null);
  assert.equal(searchChangeOf("create_note", ["a.md"], {}).follow, null);
  assert.deepEqual(searchChangeOf("save_context", ["a.md"], {}).follow, { written: ["a.md"] });
  assert.deepEqual(searchChangeOf("inbox_capture", ["0-inbox/m.md"], {}).follow, { written: ["0-inbox/m.md"] });
  assert.deepEqual(searchChangeOf("move_note", ["a.md", "b.md"], {}).follow, { moved: [["a.md", "b.md"]] });
  assert.deepEqual(searchChangeOf("move_notes", ["a.md", "b.md", "c.md", "d.md"], {}).follow, {
    moved: [["a.md", "b.md"], ["c.md", "d.md"]],
    written: [],
  });
  // A partial bulk move: one applied pair, then a copy whose source stayed.
  assert.deepEqual(searchChangeOf("move_notes", ["a.md", "b.md", "d.md"], { partial: true, moved: 1 }).follow, {
    moved: [["a.md", "b.md"]],
    written: ["d.md"],
  });
  assert.deepEqual(searchChangeOf("move_folder", ["x", "y"], { count: 3 }).follow, { moved: [["x", "y"]] });
  // Still only logical: the bucket holds the old layout until it materializes.
  assert.equal(searchChangeOf("move_folder", ["x", "y"], { status: "logical_active" }), null);
  assert.equal(searchChangeOf("move_folder", ["x", "y"], { count: 3, queued: true }), null);
  // An access change writes no text: the object's own index reads the tier live.
  assert.equal(searchChangeOf("set_visibility", ["a.md"], {}), null);
  assert.equal(searchChangeOf("set_folder_visibility", ["2-areas"], {}), null);
});
