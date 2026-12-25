/**
 * The phone's file tree (`phoneShell/PhoneFiles.tsx`): its two pure decisions,
 * which folders open so the note on screen is a visible row, and what a tap on
 * a row does.
 *
 * SABOTAGE: `foldersToReveal` returning `[]` fails the reveal cases (the note
 * on screen would sit inside a collapsed branch); `treeRowTap` answering
 * "open" for a folder fails the tap case.
 */

import { describe, expect, test } from "@jest/globals";
import { foldersToReveal, treeRowTap } from "../features/console/files/phoneTree";

describe("the phone's Files tree", () => {
  test("opens every closed folder above the note on screen, outermost first", () => {
    expect(foldersToReveal("1-projects/trips/plan.md", new Set())).toEqual(["1-projects", "1-projects/trips"]);
  });

  test("leaves folders already open alone", () => {
    expect(foldersToReveal("1-projects/trips/plan.md", new Set(["1-projects"]))).toEqual(["1-projects/trips"]);
  });

  test("has nothing to open for a top-level note or with nothing open", () => {
    expect(foldersToReveal("todo.md", new Set())).toEqual([]);
    expect(foldersToReveal(null, new Set())).toEqual([]);
  });

  test("a note opens and a folder folds in place", () => {
    expect(treeRowTap({ kind: "file", path: "todo.md" })).toBe("open");
    expect(treeRowTap({ kind: "folder", path: "1-projects" })).toBe("toggle");
    expect(treeRowTap({ kind: "loading", path: "1-projects" })).toBeNull();
  });
});
