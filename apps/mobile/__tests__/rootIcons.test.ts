/**
 * Every top-level folder gets an icon (`features/console/files/rootIcons.ts`): which folders are asked about, and
 * that a suggestion is stored once, never over an icon somebody chose meanwhile, and never twice in a session.
 */

import { describe, expect, test } from "@jest/globals";
import { ROOT_ICONS_PER_PASS, fillRootIcons, rootFoldersWithoutIcon } from "../features/console/files/rootIcons";
import type { Listings } from "../features/console/files/fileBrowser/types";
import type { FileEntry, FolderListing } from "../features/console/files/types";

const entry = (kind: "file" | "folder", path: string) => ({ kind, path, name: path }) as unknown as FileEntry;
const listing = (path: string, entries: FileEntry[]) => ({ path, entries }) as unknown as FolderListing;

describe("which top-level folders want an icon", () => {
  const listings: Listings = {
    "": listing("", [
      entry("folder", "inbox"),
      entry("folder", "lab-tests"),
      entry("folder", "organization"),
      entry("folder", ".context"),
      entry("file", "index.md"),
    ]),
    organization: listing("organization", [entry("folder", "organization/rules")]),
  };
  const iconOf = (path: string) => (path === "inbox" ? "context:part:inbox" : null);

  test("only top-level folders that draw nothing, never notes, nested folders or hidden ones", () => {
    expect(rootFoldersWithoutIcon(listings, iconOf)).toEqual(["lab-tests", "organization"]);
  });

  test("nothing before the top level has listed", () => {
    expect(rootFoldersWithoutIcon({}, iconOf)).toEqual([]);
  });
});

describe("filling them", () => {
  test("each gets the suggestion for its own name, stored once", async () => {
    const stored = new Map<string, string>();
    const asked: string[] = [];
    const tried = new Set<string>();
    const deps = {
      paths: ["lab-tests", "organization"],
      tried,
      suggest: async (path: string) => (asked.push(path), `context:icon-for-${path}`),
      set: async (path: string, icon: string) => void stored.set(path, icon),
      iconOf: (path: string) => stored.get(path) ?? null,
    };
    expect(await fillRootIcons(deps)).toEqual(["lab-tests", "organization"]);
    expect(Object.fromEntries(stored)).toEqual({ "lab-tests": "context:icon-for-lab-tests", organization: "context:icon-for-organization" });
    // A second pass in the same session asks nothing.
    expect(await fillRootIcons(deps)).toEqual([]);
    expect(asked).toEqual(["lab-tests", "organization"]);
  });

  test("an icon somebody chose meanwhile wins, and no answer or a refusal leaves the folder plain", async () => {
    const stored = new Map<string, string>([["chosen", "🍳"]]);
    const given = await fillRootIcons({
      paths: ["chosen", "untitled", "refused"],
      tried: new Set(),
      suggest: async (path) => (path === "untitled" ? null : "context:x"),
      set: async (path, icon) => {
        if (path === "refused") throw new Error("not an editor");
        stored.set(path, icon);
      },
      iconOf: (path) => stored.get(path) ?? null,
    });
    expect(given).toEqual([]);
    expect(stored.get("chosen")).toBe("🍳");
    expect(stored.has("untitled")).toBe(false);
  });

  test("a big workspace is filled a few at a time", async () => {
    const paths = Array.from({ length: ROOT_ICONS_PER_PASS + 3 }, (_, i) => `f${i}`);
    const tried = new Set<string>();
    const deps = { paths, tried, suggest: async () => "context:x", set: async () => {}, iconOf: () => null };
    expect((await fillRootIcons(deps)).length).toBe(ROOT_ICONS_PER_PASS);
    expect((await fillRootIcons(deps)).length).toBe(3);
  });
});
