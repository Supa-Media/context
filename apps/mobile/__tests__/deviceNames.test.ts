import { expect, test } from "@jest/globals";
import { foldersAbove, overlayNames, withoutNames } from "../features/offline/deviceNames";
import { overlayListings } from "../features/offline/overlay";
import { itemsFromPaths, rank } from "../features/console/files/palette";
import type { Outbox, PendingOp } from "../features/offline/outbox";
import type { FolderListing } from "../features/console/files/types";

const op = (at: number, kind: PendingOp["kind"], path: string, to?: string) => ({ id: `${at}`, kind, path, ...(to === undefined ? {} : { to }), baseEtag: null, queuedAt: at }) as unknown as PendingOp;
const outbox = (ops: PendingOp[], created: string[] = []) => ({ writes: created.map((path) => ({ path, baseEtag: null, text: "", queuedAt: 9 })), ops }) as unknown as Outbox;
const PATHS = ["home/list.md", "work/deep/old.md", "work/plan.md"];
const names = { paths: PATHS, folders: foldersAbove(PATHS, ["empty/one"]) };

test("every folder, once, with the empty ones and those above them", () => {
  expect([...names.folders].sort()).toEqual(["empty", "empty/one", "home", "work", "work/deep"]);
});

test("a change waiting to be sent is in the names as it is in the listings", () => {
  const waiting = outbox(
    [op(1, "move", "home/list.md", "home/new.md"), op(2, "trash", "work/plan.md"), op(3, "folder", "made"), op(4, "folderMove", "work", "job")],
    ["home/draft.md"],
  );
  const now = overlayNames(names, waiting);
  expect([...now.paths].sort()).toEqual(["home/draft.md", "home/new.md", "job/deep/old.md"]);
  expect([...now.folders].sort()).toEqual(["empty", "empty/one", "home", "job", "job/deep", "made"]);
  // The same as the listings say, were every folder of them loaded.
  const page = (path: string, entries: string[]): FolderListing => ({ path, folderDefault: "team", truncated: false, manifestUsable: true, entries: entries.map((each) => ({ kind: each.endsWith(".md") ? "file" : "folder", path: each, name: each.slice(each.lastIndexOf("/") + 1), visibility: "team", inherited: "team", exception: false, readOnly: false })) });
  const drawn = overlayListings({ "": page("", ["home", "work", "empty"]), home: page("home", ["home/list.md"]), work: page("work", ["work/deep", "work/plan.md"]), "work/deep": page("work/deep", ["work/deep/old.md"]) }, waiting);
  expect(Object.values(drawn).flatMap((each) => each!.entries.filter((row) => row.kind === "file").map((row) => row.path)).sort()).toEqual([...now.paths].sort());
});

test("a note made in a folder and the folder then removed is in neither", () => {
  const now = overlayNames(names, outbox([op(1, "trash", "work")].map((each) => ({ ...each, kind: "folderTrash" }) as PendingOp), ["work/draft.md"]));
  expect(now.paths).toEqual(["home/list.md"]);
  expect(now.folders).not.toContain("work");
});

test("an empty folder is found by name", () => {
  expect(rank("one", itemsFromPaths(names.paths, [], {}, names.folders)).map((match) => match.item.id)).toContain("empty/one");
});

test("nothing waiting is the same names, and no names held stay none", () => {
  expect(overlayNames(names, outbox([]))).toBe(names);
  const none = { paths: [], folders: [] };
  expect(overlayNames(none, outbox([], ["a.md"]))).toBe(none);
});

test("taking a folder away takes what is in it, and not one whose name only starts the same", () => {
  const held = { paths: ["work/a.md", "workshop/b.md"], folders: ["work", "workshop"] };
  expect(withoutNames(held, "work")).toEqual({ paths: ["workshop/b.md"], folders: ["workshop"] });
  expect(withoutNames(held, "elsewhere")).toBe(held);
});
