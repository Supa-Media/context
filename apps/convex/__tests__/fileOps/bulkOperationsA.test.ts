import { describe, expect, test } from "vitest";
import { clearanceOf } from "../../functions/lib/clearance";
import { copyPath, readFile } from "../../functions/lib/fileOps";
import { bucket, capture, shareProjects } from "./fixtures.helpers";
import {
  type KeyedBucket,
  bodyAt,
  keyedBucket, withTreeListing,
} from "../keyedFixture.fileops2.helpers";
import { setFolderVisibility, setVisibility } from "../seededRules.helpers";

/**
 * `keysUnder` walks a folder for move, copy and delete, and filtered only
 * plumbing. So a bulk operation acted on keys its caller could not see and then
 * named them back: an editor deleting a shared folder permanently destroyed the
 * owner's private note inside it, purged its `.history/` too, and was handed the
 * note's path in the result.
 *
 * Filtered rather than refused. Refusing because the tree holds something
 * invisible reports that the invisible thing is there — a caller could sort
 * "folder I can move" from "folder with a private note in it" from "folder that
 * does not exist" and localise every private note without reading one. The
 * gateway settled this for `move_folder` and wrote out the reasoning; these are
 * the control plane's copy of the same decision.
 *
 * Every case runs in a keyed workspace (`keyedFixture.fileops2.helpers.ts`): a
 * move or trash changes rows, and a permanent delete is refused.
 */
describe("a bulk operation acts only on what the caller can see", () => {
  /** `1-projects` shared, with one note inside it held back. */
  async function mixedFolder(): Promise<KeyedBucket> {
    return await keyedBucket(async (store) => {
      await shareProjects(store);
      store.seed("1-projects/mixed/public.md", "# Public\n");
      store.seed("1-projects/mixed/salaries.md", "# Salaries\n\nsecret\n");
      await setVisibility(store, {
        path: "1-projects/mixed/salaries.md",
        visibility: "private",
        clearance: clearanceOf("private"),
      });
    });
  }

  /**
   * The destination loop has to check every pair, and after the filter above
   * a *move*'s destinations all share one visibility, so only a copy can tell
   * the difference: its destinations are judged against the manifest as it
   * stands, and an existing note at one of them may carry an exception of its
   * own. Checking `pairs[0]` alone passed the entire suite twice.
   */
  test("copying checks every destination, not the first", async () => {
    const store = bucket();
    await shareProjects(store);
    store.seed("1-projects/src/aaa.md", "# A\n");
    store.seed("1-projects/src/hidden.md", "# H\n");
    // The destination folder already holds a note the caller cannot see, under
    // a name the copy would land on. It sorts after a visible one.
    store.seed("1-projects/dest/hidden.md", "# Existing\n");
    await setVisibility(store, {
      path: "1-projects/dest/hidden.md",
      visibility: "private",
      clearance: clearanceOf("private"),
    });

    const error = await capture(() =>
      copyPath(store, { from: "1-projects/src", to: "1-projects/dest", clearance: clearanceOf("team") }),
    );
    expect(error.code).toBe("FILE_NOT_FOUND");
    // The old reply quoted the invisible path back.
    expect(error.message).not.toContain("hidden.md");
    expect(store.snapshot()["1-projects/dest/aaa.md"]).toBeUndefined();
  });

  /**
   * The walk is bounded, and running out of pages used to look exactly like
   * reaching the end: a short list with nothing recorded as held back, which
   * the manifest bookkeeping then rewrote as though the whole folder had gone.
   * `listFolder` reports the same condition as `truncated` and this one said
   * nothing. Refused rather than truncated, which is what the gateway's own
   * listing helper does.
   */
  test("a walk that cannot reach the end is refused, not half-done", async () => {
    const k = await keyedBucket(async (store) => {
      await shareProjects(store);
      store.seed("1-projects/huge/aaa.md", "# A\n");
      store.seed("1-projects/huge/zdeep/secret.md", "# Salaries\n\n200k\n");
      await setFolderVisibility(store, {
        path: "1-projects/huge/zdeep",
        visibility: "private",
        clearance: clearanceOf("private"),
      });
    });

    // A tree whose pages never end. This is the shape that matters rather
    // than any particular object count: the page size a provider returns is a
    // hint, so the number of objects behind the cap is not something this code
    // can know. What it can know is that it did not finish.
    const endless = withTreeListing(k, (list) => async (options) => {
      const page = (await list(options)) as object;
      return { ...page, truncated: true, cursor: `c${Math.random()}` };
    });

    const error = await capture(() =>
      copyPath(endless, {
        from: "1-projects/huge",
        to: "1-projects/huge-copy",
        clearance: clearanceOf("team"),
      }),
    );
    expect(error.code).toBe("FOLDER_TOO_LARGE");
    // Nothing was copied and, above all, nothing was published.
    expect(await bodyAt(k, "1-projects/huge/aaa.md")).toBe("# A\n");
    const leak = await capture(() =>
      readFile(k.store, { path: "1-projects/huge/zdeep/secret.md", clearance: clearanceOf("team") }),
    );
    expect(leak.code).toBe("FILE_NOT_FOUND");
  });

  test("a store alternating two cursors does not spend the whole page budget", async () => {
    // A single-step comparison against the previous cursor passes this store
    // forever; the guard has to keep the set, which is what the gateway does.
    const k = await keyedBucket(async (store) => {
      await shareProjects(store);
      store.seed("1-projects/pingpong/a.md", "# A\n");
    });
    let calls = 0;
    const alternating = withTreeListing(k, (list) => async (options) => {
      const page = (await list(options)) as object;
      calls += 1;
      return { ...page, truncated: true, cursor: calls % 2 === 0 ? "ping" : "pong" };
    });
    const error = await capture(() =>
      copyPath(alternating, {
        from: "1-projects/pingpong",
        to: "1-projects/pingpong-copy",
        clearance: clearanceOf("team"),
      }),
    );
    // A store fault, not a folder that is too big — and it says so. Telling
    // somebody with four notes to "do it in smaller pieces" sends them round a
    // remedy that cannot terminate, because splitting a folder will never make
    // a store hand over a continuation token it does not have.
    expect(error.code).toBe("LISTING_INCOMPLETE");
    // Three calls, not a hundred: pong, ping, then pong again is a repeat.
    expect(calls).toBeLessThanOrEqual(4);
  });

  test("a store that repeats its cursor does not spend the whole page budget", async () => {
    const k = await keyedBucket(async (store) => {
      await shareProjects(store);
      store.seed("1-projects/stuck/a.md", "# A\n");
    });
    let calls = 0;
    const stuck = withTreeListing(k, (list) => async (options) => {
      calls += 1;
      const page = (await list(options)) as object;
      return { ...page, truncated: true, cursor: (options as { cursor?: string } | undefined)?.cursor ?? "same" };
    });
    const error = await capture(() =>
      copyPath(stuck, {
        from: "1-projects/stuck",
        to: "1-projects/stuck-copy",
        clearance: clearanceOf("team"),
      }),
    );
    expect(error.code).toBe("LISTING_INCOMPLETE");
    // Two calls: the first hands out "same", the second returns it unchanged.
    expect(calls).toBeLessThanOrEqual(3);
  });
});
