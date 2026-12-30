import { test } from "node:test";
import assert from "node:assert/strict";
import { keepLifecycleComments } from "../src/projects/lifecycleMigration.js";
import { parseSheet, serializeSheet } from "../src/sheets/csv.js";
import comments from "../../../packages/shared/src/cellComments.cjs";

test("migration keeps hidden discussion on the right step across reordering", () => {
  const sheet = parseSheet("id,step,link,comments:comments\na,First,one.md,\nb,Second,,\n");
  const { cell } = comments.addCellThread("", { id: "abc1", column: "link", author: "Ava", body: "Check", at: "2026-12-25T12:00:00Z" });
  assert.ok(cell);
  sheet.rows[0].comments = cell;
  const old = serializeSheet(sheet);
  const next = "id,step,assignee,blocked_by,evidence\nb,Second,builder,,\na,First,builder,,one.md\n";
  const result = keepLifecycleComments(old, next);
  assert.equal(comments.cellThreads(parseSheet(result).rows[1].comments)[0].quote, "evidence");
  assert.equal(keepLifecycleComments(old, next.split("a,First")[0]), null);
  assert.equal(keepLifecycleComments(old, old), old);
});
