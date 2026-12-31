import { describe, expect, test } from "vitest";
import { clearanceOf } from "../../functions/lib/clearance";
import { treeView } from "../../functions/lib/fileOps/walk";
import { copyPath, listFolder } from "../../functions/lib/fileOps";
import { shareProjects, capture, errorShape, names } from "./fixtures.helpers";
import { keyedBucket, PARA_SEEDS, type KeyedBucket } from "./keyedFixture.fileops1.helpers";
import { setFolderVisibility, setVisibility } from "../seededRules.helpers";

/* -------------------------------------------------------------------------- */
/*                      a destination you cannot see                          */
/* -------------------------------------------------------------------------- */

/**
 * `writeFile` states the rule at its own top: creating a note somewhere a team
 * caller cannot see means creating a note they immediately could not read, so
 * it refuses with the same not-found as a note that is not theirs.
 *
 * `copyPath` never calls it: it `store.put`s each destination directly, and did
 * not restate the rule. The
 * source was guarded and the destination was not, which cost two separate
 * things: a wider version of the oracle `createFolder` had, and a write into
 * space the caller cannot read that the caller then cannot undo.
 *
 * Moves are the workspace's object's (`apps/mcp/src/workspaceStore/moveWrites.js`), which refuses both.
 */

describe("a destination the caller cannot see", () => {
  /** `1-projects` shared, `2-areas` private, and one real note inside it. */
  async function withHiddenNote(): Promise<KeyedBucket> {
    const f = await keyedBucket(PARA_SEEDS);
    await shareProjects(f.store);
    await f.store.put("2-areas/finance/notes.md", "# Notes\n\nsalaries\n");
    return f;
  }

  test("copying cannot confirm a note exists where the caller cannot look", async () => {
    const { store } = await withHiddenNote();
    const taken = await capture(() =>
      copyPath(store, {
        from: "1-projects/context-lc.md",
        to: "2-areas/finance/notes.md",
        clearance: clearanceOf("team"),
      }),
    );
    const free = await capture(() =>
      copyPath(store, {
        from: "1-projects/context-lc.md",
        to: "2-areas/finance/never-existed.md",
        clearance: clearanceOf("team"),
      }),
    );
    expect(errorShape(taken)).toBe(errorShape(free));
    expect(taken.code).toBe("FILE_NOT_FOUND");
    // The old message quoted the path back, which is why this asserts the text
    // and not only the code.
    expect(taken.message).not.toContain("2-areas/finance/notes.md");
  });

  /**
   * A copy is not a move: `copyPrivacy` carries a note's exception but not a
   * folder's rule, so a copied folder lands under whatever rules already reach
   * it. Judging a copy against the post-move rules would let a caller copy a
   * shared folder into space they cannot see and believe it stayed shared.
   */
  test("copying a folder into space the caller cannot see is still refused", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await f.store.put("2-areas/shared/plan.md", "# Plan\n");
    await setFolderVisibility(f.store, {
      path: "2-areas/shared",
      visibility: "team",
      clearance: clearanceOf("private"),
    });
    const error = await capture(() =>
      copyPath(f.store, {
        from: "2-areas/shared",
        to: "2-areas/elsewhere",
        clearance: clearanceOf("team"),
      }),
    );
    expect(error.code).toBe("FILE_NOT_FOUND");
  });

  /**
   * A nested `team` rule has to unhide its ancestors for the same reason a
   * nested `team` exception does. Only the exceptions were scanned, so an
   * owner who shared one subfolder out of a private parent got something
   * readable by direct path and absent from the tree — the root listing came
   * back empty. The trailing slash is load-bearing here too.
   */
  test("a shared subfolder of a private folder is reachable from the root", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await f.store.put("2-areas/shared/plan.md", "# Plan\n");
    await f.store.put("2-areas/sha/secret.md", "# Secret\n");
    await setFolderVisibility(f.store, {
      path: "2-areas/shared",
      visibility: "team",
      clearance: clearanceOf("private"),
    });

    const root = await listFolder(treeView(f.store), { path: "", clearance: clearanceOf("team") });
    expect(names(root.entries)).toContain("2-areas");

    const areas = await listFolder(treeView(f.store), { path: "2-areas", clearance: clearanceOf("team") });
    expect(names(areas.entries)).toContain("shared");
    // The prefix boundary: `2-areas/sha` is not unhidden by `2-areas/shared`.
    expect(names(areas.entries)).not.toContain("sha");
    // ...and nothing private inside the parent came with it.
    expect(names(areas.entries)).not.toContain("health.md");
  });

  test("a team exception unhides its own folder and not a name it prefixes", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await shareProjects(f.store);
    await f.store.put("2-areas/finance/public.md", "# Public\n");
    await f.store.put("2-areas/fin/secret.md", "# Secret\n");
    await setVisibility(f.store, {
      path: "2-areas/finance/public.md",
      visibility: "team",
      clearance: clearanceOf("private"),
    });

    const listing = await listFolder(treeView(f.store), { path: "2-areas", clearance: clearanceOf("team") });
    expect(names(listing.entries)).toContain("finance");
    expect(names(listing.entries)).not.toContain("fin");
  });
});


/* -------------------------------------------------------------------------- */
/*                                 visibility                                 */
/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/*                 a bulk operation acts on what you can see                  */
/* -------------------------------------------------------------------------- */
