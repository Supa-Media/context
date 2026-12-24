import { describe, expect, jest, test } from "@jest/globals";

import { listOneFolder } from "../features/console/files/fileBrowser/folderListing";

/**
 * Where the file browser asks for one folder (`features/console/files/fileBrowser/folderListing.ts`).
 *
 * A workspace whose object serves its tree never reads Convex's `nodes` copy for a listing: that copy stops being
 * written when `files.tree-copy-stopped` turns on (off-Convex project), and a listing read from it would be stale.
 *
 * Sabotage: drop the `objectServes` branch, and "object serves" below fails because the tree query is asked.
 */

type Args = { workspaceId: string; path: string };
type Listing = { entries: string[] };

const ARGS: Args = { workspaceId: "w1", path: "projects" };
const FROM_TREE: Listing = { entries: ["tree"] };
const FROM_ACTION: Listing = { entries: ["action"] };

function road(serves: boolean, tree: () => Promise<Listing | null>, action: () => Promise<Listing> = async () => FROM_ACTION) {
  const fromTree = jest.fn(async (_args: Args) => await tree());
  const fromAction = jest.fn(async (_args: Args) => await action());
  const objectServes = jest.fn((_workspaceId: string) => serves);
  return { objectServes, fromTree, fromAction };
}

describe("listOneFolder", () => {
  test("object serves: the action only, never the Convex tree query", async () => {
    const r = road(true, async () => FROM_TREE);
    expect(await listOneFolder(ARGS, r)).toBe(FROM_ACTION);
    expect(r.objectServes).toHaveBeenCalledWith("w1");
    expect(r.fromTree).not.toHaveBeenCalled();
    expect(r.fromAction).toHaveBeenCalledWith(ARGS);
  });

  test("object serves: the action's refusal is the answer, not retried on the tree", async () => {
    const r = road(true, async () => FROM_TREE, async () => {
      throw new Error("refused");
    });
    await expect(listOneFolder(ARGS, r)).rejects.toThrow("refused");
    expect(r.fromTree).not.toHaveBeenCalled();
  });

  test("not served: the tree query answers, the action is not asked", async () => {
    const r = road(false, async () => FROM_TREE);
    expect(await listOneFolder(ARGS, r)).toBe(FROM_TREE);
    expect(r.fromAction).not.toHaveBeenCalled();
  });

  test("not served and the tree answers null: the action answers", async () => {
    const r = road(false, async () => null);
    expect(await listOneFolder(ARGS, r)).toBe(FROM_ACTION);
  });

  test("not served and the tree query throws: the action answers", async () => {
    const r = road(false, async () => {
      throw new Error("query failed");
    });
    expect(await listOneFolder(ARGS, r)).toBe(FROM_ACTION);
  });
});
