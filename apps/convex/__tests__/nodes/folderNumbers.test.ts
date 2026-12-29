/**
 * The one-time rename that takes the sort numbers off built-in folders
 * (`0-inbox` → `inbox`, `1-projects` → `projects`, …; owner, 2026-10-21:
 * "need to get rid of the 1- 2- prefixes we've been putting on folders").
 *
 * It renames through the same file operation the console's rename uses, at
 * the owner's clearance, so a renamed folder keeps its rows, ids, rules,
 * job and Archive twin. What it may not do is guess: a folder whose plain
 * name is already taken is left alone, and a dry run changes nothing.
 *
 * ## Sabotage record
 *
 * Applied as local edits, suite re-run, failing tests counted.
 *
 *   rename even when a sibling already has the plain name          2
 *   move in a dry run                                              1
 *   drop the job rows from the plan (root folders only)            1
 *   no pin before the rename (unkeyed file refuses it)             1
 *   no unpin after a refused rename                                1
 *   no object-home skip in run (both object-home tests)            2
 */

import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import type { Id } from "../../_generated/dataModel";
import { runMoveOperation } from "../../functions/lib/nodes/moveBarrier";
import { dropFolderNumbersIn } from "../../functions/lib/nodes/folderNumbers";
import { fixture, type Fixture } from "./moveFixture.helpers";
import { keyedFixture, liveAt, rowOf } from "./keyedFixture.helpers";
import { parentRows } from "./treeRows.helpers";

const moveFor = (f: Fixture) => async (from: string, to: string) =>
  await runMoveOperation(f.ctx, { workspaceId: f.ws, scope: "private", operation: { kind: "nodesMoveStart", from, to } }, f.store);

const run = (f: Fixture, dryRun = false) => dropFolderNumbersIn(f.ctx, f.ws, moveFor(f), dryRun);

async function folder(f: Fixture, path: string, parent?: string, role?: string): Promise<Id<"nodes">> {
  const parentId = parent === undefined ? undefined : (await rowOf(f, parent))._id;
  return await f.t.run(async (ctx) =>
    await ctx.db.insert("nodes", {
      workspaceId: f.ws,
      path,
      name: path.slice(path.lastIndexOf("/") + 1),
      kind: "folder",
      observedAt: 1,
      ...(parentId === undefined ? {} : { parentId }),
      ...(role === undefined ? {} : { role }),
    } as never),
  );
}

async function unkeyedFile(f: Fixture, path: string, parent: string): Promise<Id<"nodes">> {
  const parentId = (await rowOf(f, parent))._id;
  return await f.t.run(async (ctx) => {
    const id = await ctx.db.insert("nodes", {
      workspaceId: f.ws,
      path,
      parentId,
      name: path.slice(path.lastIndexOf("/") + 1),
      kind: "file",
      etag: "e",
      observedAt: 1,
    } as never);
    // A folder between the parent and the file is given its row, as the tree always holds one.
    await parentRows(ctx, f.ws);
    return id;
  });
}

async function roleAt(f: Fixture, path: string): Promise<string | undefined> {
  const id = (await rowOf(f, path))._id;
  return (await f.t.run(async (ctx) => await ctx.db.get(id)))?.role;
}

describe("taking the numbers off built-in folders", () => {
  test("a keyed workspace's numbered folders get their plain names, and keep their notes and ids", async () => {
    const f = await keyedFixture();
    const before = await rowOf(f, "1-projects/launch/brief.md");

    const counts = await run(f);

    expect(counts).toMatchObject({ renamed: 2, twins: 0, refused: {} });
    expect(await liveAt(f, "projects")).toBe(true);
    expect(await liveAt(f, "resources")).toBe(true);
    expect(await liveAt(f, "1-projects")).toBe(false);
    const after = await rowOf(f, "projects/launch/brief.md");
    expect(after.noteId).toBe(before.noteId);
    expect(after.storageKey).toBe(before.storageKey);
  });

  test("a file still read at its path is pinned to it and renamed with its folder", async () => {
    const f = await keyedFixture();
    await unkeyedFile(f, "1-projects/launch/attachments/.manifest.json", "1-projects/launch");

    const counts = await run(f);

    expect(counts).toMatchObject({ renamed: 2, refused: {} });
    expect(await liveAt(f, "1-projects")).toBe(false);
    const moved = await rowOf(f, "projects/launch/attachments/.manifest.json");
    // Its bytes did not move, so its key names where they are.
    expect(moved.storageKey).toBe("1-projects/launch/attachments/.manifest.json");
  });

  test("a refused rename says which refusal it was, in words a public log may print, and takes its pins back", async () => {
    const f = await keyedFixture();
    const id = await unkeyedFile(f, "1-projects/launch/old-copy.md", "1-projects/launch");
    // Something under the folder is still moving, so the rename is refused as busy.
    await f.t.run(async (ctx) => {
      await ctx.db.insert("rowMoves", {
        workspaceId: f.ws,
        from: "1-projects/launch",
        to: "elsewhere",
        trash: false,
        state: "moving",
        scope: "private",
        grantedNames: [],
        privacyEtag: null,
        pass: 1,
        moved: 0,
        left: 1,
        now: 1,
        createdAt: 1,
        updatedAt: Date.now(),
      } as never);
    });

    const counts = await run(f);

    const keys = Object.keys(counts.refused);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^CONFLICT: /);
    expect(keys[0]).not.toContain("/");
    expect(keys[0]).toMatch(/^[\x20-\x7e]+$/);
    expect(await liveAt(f, "1-projects")).toBe(true);
    expect((await f.t.run(async (ctx) => await ctx.db.get(id)))?.storageKey).toBeUndefined();
  });

  test("the folder keeps its job, so writers naming the old spelling still land in it", async () => {
    const f = await keyedFixture();
    const role = await roleAt(f, "1-projects");
    expect(role).toBe("projects");
    await run(f);
    expect(await roleAt(f, "projects")).toBe(role);
  });

  test("an Archive twin follows its folder", async () => {
    const f = await keyedFixture();
    await folder(f, "9-archive", undefined, "archive");
    await folder(f, "9-archive/1-projects", "9-archive");

    await run(f);

    expect(await liveAt(f, "archive")).toBe(true);
    expect(await liveAt(f, "archive/projects")).toBe(true);
    expect(await liveAt(f, "archive/1-projects")).toBe(false);
  });

  test("a folder whose plain name is already taken is left alone and counted", async () => {
    const f = await keyedFixture();
    await folder(f, "Projects");

    const counts = await run(f);

    expect(counts).toMatchObject({ renamed: 1, twins: 1 });
    expect(await liveAt(f, "1-projects")).toBe(true);
    expect(await liveAt(f, "Projects")).toBe(true);
    expect(await liveAt(f, "resources")).toBe(true);
  });

  test("two numbered spellings of one job: the folder doing the job takes the name, the other stays", async () => {
    const f = await keyedFixture();
    await folder(f, "4-archive");
    await folder(f, "9-archive", undefined, "archive");

    const counts = await run(f);

    expect(counts.twins).toBe(1);
    expect((await rowOf(f, "archive")).goneAt).toBeUndefined();
    expect(await roleAt(f, "archive")).toBe("archive");
    expect(await liveAt(f, "4-archive")).toBe(true);
  });

  test("a built-in nested somewhere loses its number where it is", async () => {
    const f = await keyedFixture();
    await folder(f, "work");
    await folder(f, "work/0-inbox", "work", "inbox");

    await run(f);

    expect(await liveAt(f, "work/inbox")).toBe(true);
    expect(await liveAt(f, "work/0-inbox")).toBe(false);
  });

  test("folders that only look numbered are not touched", async () => {
    const f = await keyedFixture();
    await folder(f, "2026-plans");
    await folder(f, "1-plan");
    await folder(f, "3-resources/1-projects", "3-resources");

    await run(f);

    expect(await liveAt(f, "2026-plans")).toBe(true);
    expect(await liveAt(f, "1-plan")).toBe(true);
    // Not a job's row and not at the root: a folder of that name inside Resources is somebody's own.
    expect(await liveAt(f, "resources/1-projects")).toBe(true);
  });

  test("a dry run counts and changes nothing", async () => {
    const f = await keyedFixture();
    const counts = await run(f, true);
    expect(counts).toMatchObject({ renamed: 0, wouldRename: 2 });
    expect(await liveAt(f, "1-projects")).toBe(true);
    expect(await liveAt(f, "projects")).toBe(false);
  });

  test("running it again changes nothing", async () => {
    const f = await keyedFixture();
    await run(f);
    const again = await run(f);
    expect(again).toMatchObject({ renamed: 0, wouldRename: 0, twins: 0 });
  });

  test("a private subfolder the team cannot see moves with its folder", async () => {
    const f = await keyedFixture();
    await run(f);
    expect(await liveAt(f, "projects/secret/codes.md")).toBe(true);
    expect(await liveAt(f, "1-projects/secret/codes.md")).toBe(false);
  });

  test("the pass answers with counts and never a path", async () => {
    const f = await keyedFixture();
    await folder(f, "Projects");
    const counts = await run(f);
    expect(JSON.stringify(counts)).not.toMatch(/projects|resources|archive|inbox/i);
  });

  test("the page reads keyed workspaces in order and says where to resume", async () => {
    const f = await keyedFixture();
    const page = await f.t.query(internal.functions.folderNumbers.workspacePage, { limit: 10 });
    expect(page.workspaceIds).toContain(f.ws);
    expect(page.done).toBe(true);
  });
});

describe("the run leaves a workspace whose notes live in its object alone", () => {
  // A second workspace, its notes in its object (`workspaceObjectHomes` home "object"), with a numbered folder and an
  // unkeyed file under it: the rename would pin the file and move the folder, and neither may happen there.
  async function objectWorkspace(f: Fixture): Promise<Id<"workspaces">> {
    return await f.t.run(async (ctx) => {
      const now = Date.now();
      const ws = await ctx.db.insert("workspaces", {
        slug: "object-home",
        displayName: "Object home",
        createdBy: f.ownerId,
        kind: "shared",
        structureTemplate: "para",
        createdAt: now,
        updatedAt: now,
      });
      await ctx.db.insert("workspaceObjectHomes", { workspaceId: ws, home: "object", since: now });
      const folderId = await ctx.db.insert("nodes", {
        workspaceId: ws,
        path: "1-projects",
        name: "1-projects",
        kind: "folder",
        observedAt: 1,
      } as never);
      await ctx.db.insert("nodes", {
        workspaceId: ws,
        path: "1-projects/old.md",
        parentId: folderId,
        name: "old.md",
        kind: "file",
        etag: "e",
        observedAt: 1,
      } as never);
      return ws;
    });
  }

  test("an object-home workspace is skipped before anything is pinned or renamed, and counted as left", async () => {
    const f = await keyedFixture();
    const ws = await objectWorkspace(f);

    const counts = await f.t.action(internal.functions.folderNumbers.run, { dryRun: false });

    expect(counts.left).toEqual({ object: 1 });
    expect(counts.workspaces).toBe(2);
    const rows = await f.t.run(async (ctx) =>
      await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", ws)).collect(),
    );
    expect(rows.find((row) => row.path === "1-projects")?.goneAt).toBeUndefined();
    expect(rows.find((row) => row.path === "projects")).toBeUndefined();
    expect(rows.find((row) => row.path === "1-projects/old.md")?.storageKey).toBeUndefined();
  });

  test("a bucket workspace in the same run is still planned and counted", async () => {
    const f = await keyedFixture();
    await objectWorkspace(f);

    const counts = await f.t.action(internal.functions.folderNumbers.run, { dryRun: true });

    expect(counts.left).toEqual({ object: 1 });
    expect(counts.wouldRename).toBe(2);
    expect(await liveAt(f, "1-projects")).toBe(true);
  });
});

describe("moving the default Meetings folder to the top level", () => {
  async function seeded() {
    const f = await keyedFixture();
    await f.t.run(async (ctx) => ctx.db.patch(f.ws, { kind: "personal" }));
    await folder(f, "Capture", undefined, "inbox");
    await folder(f, "Capture/meetings", "Capture", "meetings");
    await unkeyedFile(f, "Capture/meetings/sync.md", "Capture/meetings");
    return f;
  }

  test("moves once through the guarded rename and keeps names, rows and bytes", async () => {
    const f = await seeded();
    const before = await rowOf(f, "Capture/meetings/sync.md");
    const migrate = (dryRun: boolean) => dropFolderNumbersIn(f.ctx, f.ws, moveFor(f), dryRun, "meetings");
    expect(await migrate(true)).toMatchObject({ wouldRename: 1, renamed: 0 });
    expect(await liveAt(f, "Capture/meetings")).toBe(true);
    expect(await migrate(false)).toMatchObject({ renamed: 1, refused: {} });
    expect(await liveAt(f, "Capture/meetings")).toBe(false);
    expect(await liveAt(f, "1-projects")).toBe(true);
    expect(await roleAt(f, "meetings")).toBe("meetings");
    expect(await rowOf(f, "meetings/sync.md")).toMatchObject({ _id: before._id, storageKey: "Capture/meetings/sync.md" });
    expect(await migrate(false)).toMatchObject({ renamed: 0, wouldRename: 0 });
  });

  test("never combines folders or overrides an explicit destination", async () => {
    const f = await seeded();
    await folder(f, "Meetings");
    const migrate = () => dropFolderNumbersIn(f.ctx, f.ws, moveFor(f), false, "meetings");
    expect(await migrate()).toMatchObject({ twins: 1, renamed: 0 });
    await f.t.run(async (ctx) => ctx.db.patch(f.ws, { meetingsFolder: "calls" }));
    expect(await migrate()).toMatchObject({ twins: 0, renamed: 0 });
    expect(await liveAt(f, "Capture/meetings")).toBe(true);
  });
});
