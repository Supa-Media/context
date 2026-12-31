/** A person's Tex folder is opened from the Tex page, not listed among their files (Dev2, 2026-12-31). */
import { describe, expect, test } from "@jest/globals";
import { buildTreeRows } from "../features/console/files/tree";
import { isOwnWorkspace } from "../features/console/types";
import type { FileEntry, FolderListing } from "../features/console/files/types";

const entry = (kind: FileEntry["kind"], path: string): FileEntry => ({ kind, path, name: path.split("/").pop()!, visibility: "private", inherited: "private", exception: false, readOnly: false });
const listing = (path: string, entries: FileEntry[]): FolderListing => ({ path, folderDefault: "private", entries, truncated: false, manifestUsable: true });
const listings = {
  "": listing("", [entry("folder", "projects"), entry("folder", "tex"), entry("file", "tex.md")]),
  projects: listing("projects", [entry("folder", "projects/tex")]),
};
const paths = (own: boolean, selectedPath: string | null = null) =>
  buildTreeRows({ listings, expanded: new Set(["projects", "tex"]), selectedPath, own }).map((row) => row.path);

describe("a person's tex folder", () => {
  test("is not in their own file list, open or not", () => {
    expect(paths(true)).toEqual(["projects", "projects/tex", "tex.md"]);
    expect(paths(true, "tex/about.md")).toEqual(["projects", "projects/tex", "tex.md"]);
  });
  test("a shared workspace's folder of that name stays", () => {
    expect(paths(false)).toContain("tex");
  });
  test("one renamed or moved is known by its job, and another folder called tex stays", () => {
    const moved = { "": listing("", [{ ...entry("folder", "assistant"), role: "tex" }, { ...entry("folder", "tex"), role: "none" }]) };
    expect(buildTreeRows({ listings: moved, expanded: new Set(), selectedPath: null, own: true }).map((row) => row.path)).toEqual(["tex"]);
  });
  test("somebody else's personal workspace keeps it: their Tex page is not this person's", () => {
    expect(isOwnWorkspace({ kind: "personal", role: "owner" })).toBe(true);
    expect(isOwnWorkspace({ kind: "personal", role: "member" })).toBe(false);
    expect(isOwnWorkspace({ kind: "shared", role: "owner" })).toBe(false);
    expect(isOwnWorkspace(null)).toBe(false);
  });
});
