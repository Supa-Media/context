/**
 * Whole-folder archive regressions for the batch row budget, the off-switch on chunked-move pages, and a truncated
 * child listing (`files.whole-folder-moves`, SUPA-397).
 */
import { describe, expect, test } from "vitest";
import { internal } from "../../_generated/api";
import { archivePath } from "../../functions/lib/fileOps/archiving";
import { attachQueueMove } from "../../functions/lib/nodes/moveBarrier";
import { attachTreeListing } from "../../functions/lib/nodes/treeNames";
import { bigFolder, keyedFixture, liveAt, NOTE_ID, treeOf } from "./keyedFixture.helpers";
import { TEAM, type Fixture } from "./moveFixture.helpers";
import { setFolderVisibility, setVisibility } from "../seededRules.helpers";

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

describe("a whole-folder archive's batch budget, off switch and listing bound", () => {
  test("a batch of small moves caps each rowMoveBatch mutation at ROW_MOVE_MAX total rows, visible and hidden together", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFiles(f, "1-projects/pack", 251, "h", 2000);
    await childFiles(f, "1-projects/pack", 251, "n", 3000);
    for (let index = 0; index < 251; index += 1) {
      await setVisibility(f.store, { path: `1-projects/pack/h${index}.md`, visibility: "private" });
      await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: `1-projects/pack/h${index}.md`, kind: "note", tier: "private" });
    }
    await bigFolder(f, "9-archive/1-projects/pack", 0, 4000);
    const calls: { moves: { countedRows?: number }[] }[] = [];
    const original = f.ctx.runMutation;
    f.ctx.runMutation = (async (ref: unknown, args: unknown) => {
      const moves = args !== null && typeof args === "object" ? (args as { moves?: { countedRows?: number }[] }).moves : undefined;
      if (Array.isArray(moves) && moves.length > 0 && moves[0]?.countedRows !== undefined) {
        calls.push(args as { moves: { countedRows?: number }[] });
      }
      return await original(ref as never, args as never);
    }) as typeof f.ctx.runMutation;
    const archive = archiveIn(f);

    const made = await archive("1-projects/pack");

    expect(made.queued).toBe(251);
    expect(calls.length).toBeGreaterThan(1);
    for (const call of calls) {
      const rows = call.moves.reduce((sum, move) => sum + (move.countedRows ?? 1), 0);
      expect(rows).toBeLessThanOrEqual(500);
    }
    expect(await liveAt(f, "9-archive/1-projects/pack/n0.md")).toBe(true);
    expect(await liveAt(f, "9-archive/1-projects/pack/h0.md")).toBe(true);
  });

  test("a chunked whole-folder move's pages leave hidden rows behind when the switch is off", async () => {
    const f = await keyedFixture();
    await bigFolder(f, "1-projects/pack", 500, 1000);
    await childFiles(f, "1-projects/pack", 1, "h", 2000);
    await setVisibility(f.store, { path: "1-projects/pack/h0.md", visibility: "private" });
    await f.t.mutation(internal.functions.nodesAccess.consoleAccess, { workspaceId: f.ws, actorUserId: f.ownerId, path: "1-projects/pack/h0.md", kind: "note", tier: "private" });
    const started = await f.t.mutation(internal.functions.nodeRowMoves.rowMove, {
      workspaceId: f.ws,
      from: "1-projects/pack",
      to: "3-resources/moved",
      privacyEtag: await f.t.query(internal.functions.nodesAccess.privacyEtagNow, { workspaceId: f.ws }),
      chunk: { scope: "team", grantedNames: [] },
      wholeFolder: true,
      now: Date.now(),
    });
    expect(started).toMatchObject({ ok: true, kind: "folder" });
    if (!started.ok || started.chunked === undefined) throw new Error("expected a chunked move");
    await f.t.run(async (ctx) => {
      await ctx.db.insert("featureFlags", { flagId: "files.whole-folder-moves", mode: "off", updatedAt: 1, updatedBy: f.ownerId });
    });
    for (let page = 0; page < 20; page += 1) {
      const answer = await f.t.mutation(internal.functions.nodeRowMoves.rowMovePage, { id: started.chunked });
      if (answer.state === "done" || answer.state === "gone") break;
    }
    expect(await liveAt(f, "3-resources/moved/n0.md")).toBe(true);
    expect(await liveAt(f, "3-resources/moved/h0.md")).toBe(false);
    expect(await liveAt(f, "1-projects/pack/h0.md")).toBe(true);
  });

  test("a child listing cut off at the page cap refuses instead of planning from a partial list", async () => {
    const f = await keyedFixture();
    await withArchiveFolder(f);
    await bigFolder(f, "1-projects/pack", 0, 1000);
    await childFiles(f, "1-projects/pack", 1, "a", 1100);
    await bigFolder(f, "9-archive/1-projects/pack", 0, 3000);
    const archive = archiveIn(f);
    const real = (f.store as unknown as { treeListing: { list: (options: unknown) => Promise<unknown> } }).treeListing;
    let page = 0;
    let advancing = true;
    Object.defineProperty(f.store, "treeListing", {
      configurable: true,
      value: {
        ...real,
        list: async () => ({ objects: [], delimitedPrefixes: [], truncated: true, ...(advancing ? { cursor: `page-${++page}` } : {}) }),
      },
    });
    const before = await treeOf(f);

    await expect(archive("1-projects/pack")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(page).toBeGreaterThanOrEqual(50);
    expect(await treeOf(f)).toEqual(before);

    // A truncated listing that offers no advancing cursor is a partial read too, refused at once.
    advancing = false;
    await expect(archive("1-projects/pack")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await treeOf(f)).toEqual(before);
  });
});
