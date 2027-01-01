// What a recorded change tells the searches behind the response (`searchChangeOf`, `src/activity/record.js`).
import test from "node:test";
import assert from "node:assert/strict";
import { searchChangeOf } from "../src/activity/record.js";

const gone = (path) => ({ path, removed: true });
const at = (path, version = "") => ({ path, version });

test("which notes each change asks the searches to index again", () => {
  assert.deepEqual(searchChangeOf("update_note", ["a.md"], { etag: "e1" }), [at("a.md", "e1")]);
  assert.deepEqual(searchChangeOf("create_note", ["a.md"], {}), [at("a.md")]);
  assert.deepEqual(searchChangeOf("remember_fact", ["a.md"], {}), [at("a.md")]);
  assert.deepEqual(searchChangeOf("save_context", ["a.md"], {}), [at("a.md")]);
  assert.deepEqual(searchChangeOf("inbox_capture", ["0-inbox/m.md"], {}), [at("0-inbox/m.md")]);
  assert.deepEqual(searchChangeOf("move_note", ["a.md", "b.md"], {}), [gone("a.md"), at("b.md")]);
  assert.deepEqual(searchChangeOf("move_notes", ["a.md", "b.md", "c.md", "d.md"], {}), [gone("a.md"), at("b.md"), gone("c.md"), at("d.md")]);
  // A partial bulk move: one applied pair, then a copy whose source stayed.
  assert.deepEqual(searchChangeOf("move_notes", ["a.md", "b.md", "d.md"], { partial: true, moved: 1 }), [gone("a.md"), at("b.md"), at("d.md")]);
  // Told of, and no note named: a folder's worth is left to a listing.
  assert.deepEqual(searchChangeOf("move_folder", ["x", "y"], { count: 3 }), []);
  // Still only logical: the bucket holds the old layout until it materializes.
  assert.equal(searchChangeOf("move_folder", ["x", "y"], { status: "logical_active" }), null);
  assert.equal(searchChangeOf("move_folder", ["x", "y"], { count: 3, queued: true }), null);
  // An access change writes no text: the object's own index reads the tier live.
  assert.equal(searchChangeOf("set_visibility", ["a.md"], {}), null);
  assert.equal(searchChangeOf("set_folder_visibility", ["2-areas"], {}), null);
});
