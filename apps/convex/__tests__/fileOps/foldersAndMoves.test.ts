import { describe, expect, test } from "vitest";
import { clearanceOf } from "../../functions/lib/clearance";
import { createFolder, listFolder, renderNewFolderAbout } from "../../functions/lib/fileOps";
import { treeView } from "../../functions/lib/fileOps/walk";
import { NOW, shareProjects, capture, errorShape, names } from "./fixtures.helpers";
import {
  keyedBucket,
  KeyedBucket,
  liveAt,
  liveRowsUnder, PARA_SEEDS, rowRulesOf,
  textAt,
} from "./keyedFixture.fileops1.helpers";

/** The rules a keyed bucket's rows give a reader: the answer `canSee` is asked with. */
const manifestOf = rowRulesOf;

/** The note's live rows beneath a folder, as paths, folder itself excluded. */
async function notesUnder(f: KeyedBucket, folder: string): Promise<string[]> {
  return (await liveRowsUnder(f, folder)).filter((path) => path !== folder);
}

/* -------------------------------------------------------------------------- */
/*                          creating, copying, moving                         */
/* -------------------------------------------------------------------------- */

describe("creating a folder", () => {
  test("writes an about.md so the folder is real for every other tool", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    const created = await createFolder(f.store, {
      path: "1-projects/new-thing",
      clearance: clearanceOf("private"),
      now: NOW,
    });
    expect(created.readme).toBe("1-projects/new-thing/about.md");
    expect(await liveAt(f, "1-projects/new-thing/about.md")).toBe(true);
    expect(await liveAt(f, "1-projects/new-thing/README.md")).toBe(false);
    const listing = await listFolder(treeView(f.store), { path: "1-projects", clearance: clearanceOf("private") });
    expect(names(listing.entries)).toContain("new-thing");
  });

  /**
   * A new folder's one key is its about note, written empty: a heading would
   * title the folder page and go stale when the folder is renamed.
   */
  test("the about.md is written empty", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    const created = await createFolder(f.store, {
      path: "1-projects/new-thing",
      clearance: clearanceOf("private"),
      now: NOW,
    });
    expect(created.readme).toBe("1-projects/new-thing/about.md");
    expect(await textAt(f, created.readme)).toBe("");
    expect(await notesUnder(f, "1-projects/new-thing")).toEqual(["1-projects/new-thing/about.md"]);
    expect(renderNewFolderAbout("1-projects/new-thing")).toBe("");
  });

  test("creating one twice is refused rather than silently reused", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await createFolder(f.store, { path: "1-projects/new-thing", clearance: clearanceOf("private"), now: NOW });
    const error = await capture(() =>
      createFolder(f.store, { path: "1-projects/new-thing", clearance: clearanceOf("private"), now: NOW }),
    );
    expect(error.code).toBe("DESTINATION_EXISTS");
  });

  /**
   * "That folder already exists" is a true sentence and, said to someone who
   * cannot see the folder, it is also a disclosure. Both existing tests above
   * run at `private` scope, so the whole team-scope population of this
   * operation was untested — and it answered `DESTINATION_EXISTS` for a folder
   * the same caller's `listFolder` refuses to admit is there.
   *
   * The damage is that a miss is uniform. Every name that is not there answers
   * `FILE_NOT_FOUND`, so any other answer is a confirmed hit, and the names
   * worth guessing in somebody's private half are short words: a client, an
   * employer, a diagnosis, a legal matter. No manifest rule names `finance`
   * here — this is object existence leaking on its own, not the rule set.
   */
  test("a hidden folder is not confirmed by trying to create it", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await shareProjects(f.store);
    await f.store.put("2-areas/finance/README.md", "# Finance\n");

    // The premise: at team scope `2-areas` is not in the tree at all.
    const root = await listFolder(treeView(f.store), { path: "", clearance: clearanceOf("team") });
    expect(names(root.entries)).not.toContain("2-areas");

    const hit = await capture(() =>
      createFolder(f.store, { path: "2-areas/finance", clearance: clearanceOf("team"), now: NOW }),
    );
    const miss = await capture(() =>
      createFolder(f.store, { path: "2-areas/never-existed", clearance: clearanceOf("team"), now: NOW }),
    );
    expect(errorShape(hit)).toBe(errorShape(miss));
    expect(hit.code).toBe("FILE_NOT_FOUND");

    // ...and the refusal is not a blanket one. A guard that refused every
    // team-scope creation would satisfy the two assertions above while
    // breaking the operation for every editor who is allowed to use it.
    const allowed = await createFolder(f.store, {
      path: "1-projects/new-thing",
      clearance: clearanceOf("team"),
      now: NOW,
    });
    expect(allowed.readme).toBe("1-projects/new-thing/about.md");
  });
});
