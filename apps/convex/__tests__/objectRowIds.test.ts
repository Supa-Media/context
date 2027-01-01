/**
 * Rows the workspace object made are named by the object's own id (`nodes.objectId`), not by their Convex `_id`.
 *
 * Sabotage, expected to fail a case here: drop the `objectId` branch from `objectRowOf` (a row is named by its `_id`).
 */

import { describe, expect, test } from "vitest";
import { objectRowOf } from "../functions/lib/workspaceObjects/rows";

const OBJECT_ID = `o_${"a".repeat(32)}`;

describe("objectRowOf names a row by the object's id", () => {
  test("a row with an objectId is named by it", () => {
    const row = objectRowOf({ _id: "k_convex_1", objectId: OBJECT_ID, path: "a.md", kind: "file", noteId: "n1" }, 5);
    expect(row).toMatchObject({ id: OBJECT_ID, path: "a.md", noteId: "n1", at: 5 });
  });

  test("a row without an objectId is named by String(_id)", () => {
    const row = objectRowOf({ _id: "k_convex_2", path: "a.md", kind: "file" }, 5);
    expect(row).toMatchObject({ id: "k_convex_2" });
  });

  test("an empty objectId falls back to _id", () => {
    const row = objectRowOf({ _id: "k_convex_3", objectId: "", path: "a.md", kind: "file" }, 5);
    expect(row).toMatchObject({ id: "k_convex_3" });
  });

  test("a gone row answers null whichever id it has", () => {
    expect(objectRowOf({ _id: "k_convex_4", objectId: OBJECT_ID, path: "a.md", kind: "file", goneAt: 1 }, 5)).toBeNull();
  });
});
