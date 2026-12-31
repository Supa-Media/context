import { describe, expect, test } from "vitest";
import { clearanceOf } from "../../functions/lib/clearance";
import { copyPath, createFolder, duplicateName, duplicatePath, listFolder, renderNewFolderAbout } from "../../functions/lib/fileOps";
import { treeView } from "../../functions/lib/fileOps/walk";
import { canSee } from "../../functions/lib/privacy";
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

describe("duplicate names", () => {
  test("follows Obsidian's convention", () => {
    expect(duplicateName("foo.md", new Set())).toBe("foo copy.md");
    expect(duplicateName("foo.md", new Set(["foo copy.md"]))).toBe("foo copy 2.md");
    expect(duplicateName("foo.md", new Set(["foo copy.md", "foo copy 2.md"]))).toBe(
      "foo copy 3.md",
    );
  });

  test("a folder with no extension keeps its whole name", () => {
    expect(duplicateName("notes", new Set())).toBe("notes copy");
  });

  test("a dotfile-looking name is not split at its leading dot", () => {
    expect(duplicateName(".keep", new Set())).toBe(".keep copy");
  });
});


describe("copying and duplicating", () => {
  test("a copy of an inherited-private note does not become readable by landing in a shared folder", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await shareProjects(f.store);
    await copyPath(f.store, {
      from: "2-areas/health.md",
      to: "1-projects/health-copy.md",
      clearance: clearanceOf("private"),
    });
    const manifest = await manifestOf(f);
    expect(canSee("1-projects/health-copy.md", "team", manifest.rules, manifest.overrides)).toBe(false);
    // The original is untouched, which is what makes this one hard to notice.
    expect(canSee("2-areas/health.md", "team", manifest.rules, manifest.overrides)).toBe(false);
  });

  test("a copied folder that was private only because its parent is carries one rule, not an exception per note", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await shareProjects(f.store);
    await f.store.put("2-areas/clinic/notes.md", "# Notes\n");
    await f.store.put("2-areas/clinic/deep/more.md", "# More\n");
    await copyPath(f.store, {
      from: "2-areas/clinic",
      to: "1-projects/clinic",
      clearance: clearanceOf("private"),
    });
    const manifest = await manifestOf(f);
    expect(canSee("1-projects/clinic/deep/more.md", "team", manifest.rules, manifest.overrides)).toBe(false);
    expect(manifest.overrides.has("1-projects/clinic/notes.md")).toBe(false);
    expect(manifest.rules.find((rule) => rule.prefix === "1-projects/clinic")?.vis).toBe("private");
  });

  test("duplicate lands beside the original under a free name", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    const result = await duplicatePath(f.store, {
      path: "1-projects/context-lc.md",
      clearance: clearanceOf("private"),
    });
    expect(result.to).toBe("1-projects/context-lc copy.md");
    expect(await textAt(f, result.to)).toContain("# Context.LC");
    expect(await textAt(f, "1-projects/context-lc.md")).toContain("# Context.LC");
  });

  test("duplicating twice does not collide", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await duplicatePath(f.store, { path: "1-projects/context-lc.md", clearance: clearanceOf("private") });
    const second = await duplicatePath(f.store, {
      path: "1-projects/context-lc.md",
      clearance: clearanceOf("private"),
    });
    expect(second.to).toBe("1-projects/context-lc copy 2.md");
  });

  test("paste puts a copy at an explicit destination", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await copyPath(f.store, {
      from: "1-projects/context-lc.md",
      to: "2-areas/context-lc.md",
      clearance: clearanceOf("private"),
    });
    expect(await textAt(f, "2-areas/context-lc.md")).toContain("# Context.LC");
    expect(await textAt(f, "1-projects/context-lc.md")).toContain("# Context.LC");
  });

  test("a copy keeps the original's visibility rather than inheriting a wider one", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    await shareProjects(f.store);
    await copyPath(f.store, {
      from: "1-projects/pay.md",
      to: "1-projects/pay-2027.md",
      clearance: clearanceOf("private"),
    });
    expect((await manifestOf(f)).overrides.get("1-projects/pay-2027.md")).toBe("private");
  });

  test("pasting over something is refused", async () => {
    const f = await keyedBucket(PARA_SEEDS);
    const error = await capture(() =>
      copyPath(f.store, {
        from: "1-projects/context-lc.md",
        to: "1-projects/pay.md",
        clearance: clearanceOf("private"),
      }),
    );
    expect(error.code).toBe("DESTINATION_EXISTS");
  });
});

/* -------------------------------------------------------------------------- */
/*                            archiving and deleting                          */
/* -------------------------------------------------------------------------- */


