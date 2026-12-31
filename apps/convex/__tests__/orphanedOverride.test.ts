/**
 * An exception can outlive the note it was written for.
 *
 * ## WHY THIS SUITE EXISTS
 *
 * A note trashed in the workspace's object keeps the setting on its row there, and
 * a restore brings it back with it. The rules a reader is judged by may still name
 * the path the note left.
 *
 * The consequence nobody wrote down is the window in between. Between the
 * trash and the next write, the manifest names a path with no object at it,
 * and **a create at that path inherits the dead note's exception.**
 *
 * `writeFile` asked one question — `canSee(path, …)` — under a comment arguing
 * that creating a note where a team caller cannot see it would be creating a
 * note they immediately could not read. True, and it is the read direction.
 * The gateway's `write_note` asks a second question this door did not:
 *
 *     if (scope === "team" && !existing && inheritedVisibility !== "team")
 *       return writePermissionError("write destination");
 *
 * **Not "can this caller see this path" but "does the FOLDER admit a note from
 * this tier".** `canSee` honours the exact override; `visibilityOf` does not.
 * So with an orphaned `team` exception sitting in a private folder, the gateway
 * refused and the console wrote — one operation, two engines, two answers,
 * which is the shape that makes comparing the two engines worth doing at all:
 * being right in one of them reads, from inside it, exactly like being right.
 *
 * What is proved here:
 *
 *  1. a team-tier caller cannot create a note at an orphaned override inside a
 *     folder the owner keeps private — the escalation this closes;
 *  2. the ordinary team create, in a genuinely team folder, still works;
 *  3. a group-named caller still reaches a folder named to their group;
 *  4. the owner is unaffected at every path;
 */

import { describe, expect, test } from "vitest";
import { trashRows } from "./rowEdits.helpers";
import { clearanceOf } from "../functions/lib/clearance";
import { type FileStore, writeFile } from "../functions/lib/fileOps";
import { PRIVACY_KEY, parsePrivacyManifest } from "../functions/lib/privacy";
import { type KeyedBucket, keyedBucket, liveAt, textAt } from "./fileOps/keyedFixture.fileops1.helpers";
import { setFolderVisibility, setVisibility } from "./seededRules.helpers";
import { nodeAt as treeNodeAt } from "../functions/lib/nodes/paths";

async function bucket(): Promise<KeyedBucket> {
  // A folder's access lives on its row, so the folder a test opens to the team holds a note before it does.
  return await keyedBucket({
    "2-areas/review.md": "# Review\n\nthe owner's own note\n",
    "1-projects/plan.md": "# Plan\n",
  });
}

/** The token a row naming a group carries in the rendered rules: `@#<noteId>` of the row itself. */
async function groupTokenOf(f: KeyedBucket, path: string): Promise<string> {
  const noteId = await f.t.run(async (ctx) => {
    const rows = [await treeNodeAt(ctx.db, f.workspaceId, path)].flatMap((row) => (row === null ? [] : [row]));
    return rows.find((row) => row.goneAt === undefined)?.noteId;
  });
  if (noteId === undefined) throw new Error(`no live row at ${path}`);
  return `@#${noteId}`;
}

async function privacy(store: FileStore) {
  const object = await store.get(PRIVACY_KEY);
  return parsePrivacyManifest(await object!.text());
}

/** Publish one note out of the private `2-areas`, then trash it. */
async function orphanAnOverride(f: KeyedBucket): Promise<void> {
  await setVisibility(f.store, {
    path: "2-areas/review.md",
    visibility: "team",
    clearance: clearanceOf("private"),
  });
  await trashRows(f.t, f.workspaceId, "2-areas/review.md");
  const state = await privacy(f.store);
  // The premise, asserted rather than assumed: the exception really is still
  // there with nothing at that path. If trash ever starts clearing it, this
  // whole suite is about a window that no longer exists and should say so.
  expect(state.overrides.get("2-areas/review.md")).toBe("team");
  expect(await liveAt(f, "2-areas/review.md")).toBe(false);
}

describe("an exception that outlived its note", () => {
  test("a team caller cannot create a note at it inside a private folder", async () => {
    const f = await bucket();
    await orphanAnOverride(f);

    // Refused as a note the team caller cannot see, not as a write it may not make in that folder.
    await expect(
      writeFile(f.store, {
        path: "2-areas/review.md",
        text: "# Review\n\nwritten by a team member into the owner's private folder\n",
        clearance: clearanceOf("team"),
        now: Date.UTC(2026, 8, 18),
      }),
    ).rejects.toMatchObject({ code: "FILE_NOT_FOUND" });
    expect(await liveAt(f, "2-areas/review.md")).toBe(false);
  });

  test("the ordinary team create still works in a genuinely team folder", async () => {
    const f = await bucket();
    await setFolderVisibility(f.store, {
      path: "1-projects",
      visibility: "team",
      clearance: clearanceOf("private"),
    });
    await writeFile(f.store, {
      path: "1-projects/new.md",
      text: "# New\n",
      clearance: clearanceOf("team"),
      now: Date.UTC(2026, 8, 18),
    });
    expect(await textAt(f, "1-projects/new.md")).toBe("# New\n");
  });

  test("a group-named caller still reaches a folder named to their group", async () => {
    const f = await bucket();
    await f.t.run(async (ctx) => {
      const owner = (await ctx.db.query("workspaceMembers").first())!.userId;
      await ctx.db.insert("workspaceGroups", { workspaceId: f.workspaceId, name: "circle", createdBy: owner, createdAt: 1 });
    });
    await setFolderVisibility(f.store, {
      path: "1-projects",
      visibility: "@circle" as never,
      clearance: clearanceOf("private"),
    });
    // A row names its group by a token derived from the row's own id, and that token is the name a member answers to.
    // The folder was shared with the group to edit, so its member holds the token's `!edit` name as well.
    const token = await groupTokenOf(f, "1-projects");
    const inCircle = clearanceOf("team", [token, `${token}!edit`]);
    // Non-vacuity: without the group's name, the team caller is refused there.
    await expect(
      writeFile(f.store, { path: "1-projects/other.md", text: "# Other\n", clearance: clearanceOf("team"), now: Date.UTC(2026, 8, 18) }),
    ).rejects.toMatchObject({ code: "FILE_NOT_FOUND" });
    await writeFile(f.store, {
      path: "1-projects/new.md",
      text: "# New\n",
      clearance: inCircle as never,
      now: Date.UTC(2026, 8, 18),
    });
    expect(await textAt(f, "1-projects/new.md")).toBe("# New\n");
  });

  test("the owner is unaffected", async () => {
    const f = await bucket();
    await orphanAnOverride(f);
    await writeFile(f.store, {
      path: "2-areas/review.md",
      text: "# Review\n\nthe owner's replacement\n",
      clearance: clearanceOf("private"),
      now: Date.UTC(2026, 8, 18),
    });
    expect(await textAt(f, "2-areas/review.md")).toBe("# Review\n\nthe owner's replacement\n");
  });
});

test("a mobile recording cannot inherit a shared month even for its owner", async () => {
  const f = await keyedBucket({ "meetings/2026-09/example.md": "# Example" });
  const path = "meetings/2026-09/2026-09-06-call-12345678.md";
  const clearance = clearanceOf("private");
  await setFolderVisibility(f.store, { path: "meetings/2026-09", visibility: "team", clearance });
  const text = "---\ntype: meeting\nmeeting-id: mtg_12345678\n---\n# Call\n";
  await expect(writeFile(f.store, { path, text, clearance, now: Date.now() })).rejects.toMatchObject({ code: "MEETING_PRIVACY_REQUIRED" });
  expect(await liveAt(f, path)).toBe(false);
  await setFolderVisibility(f.store, { path: "meetings/2026-09", visibility: "private", clearance });
  await writeFile(f.store, { path, text, clearance, now: Date.now() });
  expect(await liveAt(f, path)).toBe(true);
});
