/**
 * Whole-folder archive regressions for the 333dd6e0 correctness review: a split hidden destination folder merges
 * a visible folder collision, an over-cap arrival's forwarding keeps the visible path after a hidden displacement,
 * and the batch rollback loop takes back a committed large move when a later move refuses.
 */
import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { archivePath } from "../../functions/lib/fileOps/archiving";
import { attachQueueMove } from "../../functions/lib/nodes/moveBarrier";
import { startRowMoveBatch } from "../../functions/lib/nodes/rowMoveBatch";
import { attachTreeListing } from "../../functions/lib/nodes/treeNames";
import { bigFolder, keyedFixture, liveAt, NOTE_ID, treeOf } from "./keyedFixture.helpers";
import { TEAM, type Fixture } from "./moveFixture.helpers";
import { setFolderVisibility, setVisibility } from "../seededRules.helpers";
import { forwardPath, readForwarding } from "../../../mcp/src/forwarding.js";

async function withArchiveFolder(f: Fixture) {
  await f.t.run(async (ctx) => {
    await ctx.db.insert("nodes", {
      workspaceId: f.ws,
      noteId: NOTE_ID(9000),
      path: "9-archive",
      name: "9-archive",
      kind: "folder",
      role: "archive",
      observedAt: 1,
    });
  });
  await setFolderVisibility(f.store, { path: "9-archive", visibility: "team" });
}

/** A folder row under `folder` with `count` files, wired by parent id so the tree lists it beneath the folder. */
async function childFolder(f: Fixture, folder: string, count: number, base: number) {
  const name = folder.slice(folder.lastIndexOf("/") + 1);
  await f.t.run(async (ctx) => {
    const parentPath = folder.slice(0, folder.lastIndexOf("/"));
    const parent = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.ws).eq("path", parentPath)).collect())
      .find((row) => row.goneAt === undefined && row.kind === "folder");
    const id = await ctx.db.insert("nodes", {
      workspaceId: f.ws,
      noteId: NOTE_ID(base - 1),
      path: folder,
      parentId: parent?._id,
      name,
      kind: "folder",
      observedAt: 1,
    });
    for (let index = 0; index < count; index += 1) {
      await ctx.db.insert("nodes", {
        workspaceId: f.ws,
        noteId: NOTE_ID(base + index),
        path: `${folder}/n${index}.md`,
        parentId: id,
        name: `n${index}.md`,
        kind: "file",
        etag: "e",
        observedAt: 1,
        storageKey: `notes/${NOTE_ID(base + index)}.md`,
      });
    }
  });
}

async function childFiles(f: Fixture, folder: string, count: number, prefix: string, base: number) {
  await f.t.run(async (ctx) => {
    const parent = (await ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", f.ws).eq("path", folder)).collect())
      .find((row) => row.goneAt === undefined && row.kind === "folder");
    if (parent === undefined) throw new Error(`no folder ${folder}`);
    for (let index = 0; index < count; index += 1) {
      const name = `${prefix}${index}.md`;
      await ctx.db.insert("nodes", {
        workspaceId: f.ws,
        noteId: NOTE_ID(base + index),
        path: `${folder}/${name}`,
        parentId: parent._id,
        name,
        kind: "file",
        etag: "e",
        observedAt: 1,
        storageKey: `notes/${NOTE_ID(base + index)}.md`,
      });
    }
  });
}

function archiveIn(f: Fixture) {
  const args = { workspaceId: f.ws, scope: TEAM.scope, operation: { kind: "archive" as const } };
  attachQueueMove(f.ctx, args, f.store, f.store);
  attachTreeListing(f.ctx, f.ws, f.store);
  return (path: string) => archivePath(f.store, { path, clearance: TEAM, now: Date.now(), wholeFolder: true });
}

describe("whole-folder archive split, forwarding and rollback", () => {
  test("a split hidden destination folder merges a visible folder collision at its restored path instead of numbering it", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/sub", 0, 1100);
    await childFolder(f, "1-projects/pack/sub/child", 0, 1200);
    await childFiles(f, "1-projects/pack/sub/child", 1, "s", 1300);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/sub", 0, 3100);
    await childFolder(f, "9-archive/1-projects/pack/sub/child", 0, 3200);
    await childFiles(f, "9-archive/1-projects/pack/sub/child", 1, "c", 3300);
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/sub", visibility: "private" });
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/sub/child", visibility: "team" });
    const access = (path: string, kind: "folder" | "note", tier: "private" | "team") =>
      f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path, kind, tier });
    await access("9-archive", "folder", "team");
    await access("9-archive/1-projects/pack/sub", "folder", "private");
    await access("9-archive/1-projects/pack/sub/child", "folder", "team");
    await access("9-archive/1-projects/pack/sub/child/c0.md", "note", "team");
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.paths).toContain("9-archive/1-projects/pack/sub/child/s0.md");
    expect(made.paths).not.toContain("9-archive/1-projects/pack/sub/child (2)");
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/child/s0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/child/c0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/sub/child (2)/s0.md")).toBe(false);
    // Old links to the restored visible note stay on its own path, not the hidden aside.
    const ledger = await readForwarding(f.store);
    expect(forwardPath(ledger, "9-archive/1-projects/pack/sub/child/c0.md")).toBe("9-archive/1-projects/pack/sub/child/c0.md");
  });

  test("an over-cap visible arrival's forwarding follows the hidden displacement and stays the visible path", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFolder(f, "1-projects/pack/secret", 501, 1100);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    await childFolder(f, "9-archive/1-projects/pack/secret", 1, 3100);
    await setFolderVisibility(f.store, { path: "9-archive/1-projects/pack/secret", visibility: "private" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "9-archive", kind: "folder", tier: "team" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "9-archive/1-projects/pack/secret", kind: "folder", tier: "private" });
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.to).toBe("9-archive/1-projects/pack/secret");
    const ledger = await readForwarding(f.store);
    expect(forwardPath(ledger, "1-projects/pack/secret/n0.md")).toBe("9-archive/1-projects/pack/secret/n0.md");
    expect(forwardPath(ledger, "9-archive/1-projects/pack/secret/n0.md")).toBe("9-archive/1-projects/pack/secret (2)/n0.md");
  });

  test("a later refused small move rolls back the committed over-cap move whole", async () => {
    const f = await keyedFixture();
    await childFolder(f, "1-projects/big", 501, 1000);
    const before = await treeOf(f);

    await expect(startRowMoveBatch(f.ctx, {
      workspaceId: f.ws,
      store: f.store,
      moves: [
        { from: "1-projects/big", to: "3-resources/moved-big" },
        { from: "1-projects/keep.md", to: "3-resources/moved-note.md", expectedEtag: "not-the-etag" },
      ],
      clearance: TEAM,
      now: Date.now(),
      wholeFolder: true,
    })).rejects.toMatchObject({ code: "CONFLICT" });

    expect(await liveAt(f, "1-projects/big")).toBe(true);
    expect(await liveAt(f, "1-projects/big/n0.md")).toBe(true);
    expect(await liveAt(f, "3-resources/moved-big")).toBe(false);
    expect(await liveAt(f, "3-resources/moved-big/n0.md")).toBe(false);
    expect(await liveAt(f, "1-projects/keep.md")).toBe(true);
    expect(await liveAt(f, "3-resources/moved-note.md")).toBe(false);
    expect(await treeOf(f)).toEqual(before);
    expect(await readForwarding(f.store)).toMatchObject({ version: 1, entries: [] });
  });
});
