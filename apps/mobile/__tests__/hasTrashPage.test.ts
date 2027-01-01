import { describe, expect, test } from "@jest/globals";
import { hasTrashPage } from "../features/console/trash/TrashRouteContext";

describe("which workspaces have a Trash page", () => {
  test("a cloud one does", () => {
    expect(hasTrashPage({ demo: false, visiting: false })).toBe(true);
  });

  test("one kept on a computer has its trash folder instead, so the tree never shows two", () => {
    expect(hasTrashPage({ demo: false, visiting: false, hosting: "local" })).toBe(false);
  });

  test("the demo and a visitor have neither", () => {
    expect(hasTrashPage({ demo: true, visiting: false })).toBe(false);
    expect(hasTrashPage({ demo: false, visiting: true })).toBe(false);
  });
});
