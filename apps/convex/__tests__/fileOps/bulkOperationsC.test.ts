import { describe, expect, test } from "vitest";
import { clearanceOf } from "../../functions/lib/clearance";
import { type FileStore, copyPath, duplicatePath } from "../../functions/lib/fileOps";
import { PRIVACY_KEY } from "../../functions/lib/privacy";
import { bucket, shareProjects, capture } from "./fixtures.helpers";
import { setVisibility } from "../seededRules.helpers";
import { withTreeOf } from "../storeStub.helpers";

describe('a bulk operation acts only on what the caller can see', () => {

  /**
   * "The destination must not exist" is about a destination of either kind.
   * File-onto-file was always caught by the collision loop and folder-onto-
   * folder by the merge refusal; the two crossed pairs went through and left a
   * file key shadowing a folder prefix, which some stores cannot even
   * represent.
   */
  /**
   * `privacy.md` is the access map for the whole context, readable only at
   * owner scope — and `copyPath` checked `assertWritablePath` on its
   * destination and never on its source, so an owner could copy it into a
   * shared folder and hand every member the complete list of their private
   * folders by name. Measured before
   * the fix: 935 bytes of `folder_defaults`, readable at team scope.
   */
  test("the privacy manifest cannot be copied out of itself", async () => {
    const store = bucket();
    await shareProjects(store);

    const copied = await capture(() =>
      copyPath(store, { from: PRIVACY_KEY, to: "1-projects/leaked.md", clearance: clearanceOf("private") }),
    );
    expect(copied.code).toBe("PRIVACY_MANIFEST_READ_ONLY");
    expect(store.snapshot()["1-projects/leaked.md"]).toBeUndefined();

    // The same refusal a duplicate
    // gets, since it routes through here.
    const duplicated = await capture(() =>
      duplicatePath(store, { path: PRIVACY_KEY, clearance: clearanceOf("private") }),
    );
    expect(duplicated.code).toBe("PRIVACY_MANIFEST_READ_ONLY");
  });

  /**
   * The name a duplicate picks has to consider names it cannot see. Choosing
   * from the visible siblings alone lands on a name a hidden note may hold,
   * `copyPath` then refuses it, and Duplicate answers "that file does not
   * exist" if and only if a private note occupies the "… copy" name — which a
   * team caller can aim by writing the name they want to test first.
   */
  test("duplicating steps over a name only a hidden note holds", async () => {
    async function duplicate(hidden: boolean) {
      const store = bucket();
      await shareProjects(store);
      store.seed("1-projects/note.md", "# Note\n");
      if (hidden) {
        store.seed("1-projects/note copy.md", "# Held back\n");
        await setVisibility(store, {
          path: "1-projects/note copy.md",
          visibility: "private",
          clearance: clearanceOf("private"),
        });
      }
      return duplicatePath(store, { path: "1-projects/note.md", clearance: clearanceOf("team") });
    }

    // Both succeed; only the name differs, which is what a duplicate is for.
    expect((await duplicate(false)).paths).toEqual(["1-projects/note copy.md"]);
    expect((await duplicate(true)).paths).toEqual(["1-projects/note copy 2.md"]);
  });

  test("a name in use by a subfolder is stepped over when duplicating", async () => {
    const store = bucket();
    await shareProjects(store);
    store.seed("1-projects/note.md", "# Note\n");
    // A FOLDER holding the name the duplicate would pick. Landing a file key
    // beside a folder prefix is a shape some stores cannot hold.
    store.seed("1-projects/note copy.md/inner.md", "# Inner\n");

    const duplicated = await duplicatePath(store, { path: "1-projects/note.md", clearance: clearanceOf("team") });
    expect(duplicated.paths).toEqual(["1-projects/note copy 2.md"]);
  });

  test("a name walk that cannot finish refuses the duplicate", async () => {
    const store = bucket();
    await shareProjects(store);
    store.seed("1-projects/note.md", "# Note\n");
    store.seed("1-projects/note copy.md", "# Held back\n");
    await setVisibility(store, {
      path: "1-projects/note copy.md",
      visibility: "private",
      clearance: clearanceOf("private"),
    });

    // A page that drops the earlier key — a provider returning fewer objects
    // than asked for, which S3 and some other stores both may do. Without the refusal the
    // walk misses `note copy.md`, `duplicateName` picks it, and the guard
    // answers "that file does not exist" — the oracle this test's neighbour
    // exists to close, reopened by an incomplete listing.
    const thin: FileStore = withTreeOf({
      ...store,
      list: async (options) => {
        const page = await store.list(options);
        return {
          ...page,
          objects: (page.objects ?? []).slice(-1),
          truncated: true,
          cursor: `c${Math.random()}`,
        };
      },
    });
    const error = await capture(() =>
      duplicatePath(thin, { path: "1-projects/note.md", clearance: clearanceOf("team") }),
    );
    expect(error.code).toBe("FOLDER_TOO_LARGE");
  });
});
