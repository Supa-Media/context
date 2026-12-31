/**
 * A move or a trash as Convex's own test rows see it. A person's move is made in the workspace's object
 * (`apps/mcp/src/workspaceStore/moveWrites.js`); these put the rows where that leaves them, for the tests of what
 * still reads rows, and `objectMoved` then makes the call the object makes (`POST /gateway/rows/mirror`), and records
 * the forwarding the gateway records, so what follows a moved path follows it as in production.
 */

import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { refreshSnapshot } from "../functions/lib/nodes/accessBackfill";
import { nodeAt, nodePaths } from "../functions/lib/nodes/paths";
import { chainAt, removeReplaced, standFolders } from "../functions/lib/nodes/standFolders";
import { nameOf } from "../functions/lib/nodes/table";
import type { TestConvex } from "./fixtures.helpers";

/** Where the app is told a note went when it was trashed (`trashedNotes.readTrashedNote`, `where`), or `null`. */
export const whereTrashed = async (who: Pick<TestConvex, "action">, workspaceId: Id<"workspaces">, path: string) =>
  (await who.action(api.functions.trashedNotes.readTrashedNote, { workspaceId, path, where: true })).where;

type Runner = Pick<TestConvex, "run" | "mutation">;
type Ws = Id<"workspaces">;

/** Put the row at `from`, and everything beneath it, at `to`. Throws when nothing is live there. */
export async function moveRows(t: Pick<TestConvex, "run">, workspaceId: Ws, from: string, to: string, now = Date.now()): Promise<{ kind: "file" | "folder" }> {
  return await t.run(async (raw) => {
    const ctx = raw as unknown as MutationCtx;
    const paths = await nodePaths(ctx.db, workspaceId);
    const root = await paths.liveAt(from);
    if (root === null) throw new Error(`no live row at ${from}`);
    const below: Doc<"nodes">[] = [];
    await paths.below(from, (doc) => {
      if (doc.goneAt === undefined) below.push(doc);
      return true;
    });
    const chain = await chainAt(ctx.db, workspaceId, to);
    const held = await nodeAt(ctx.db, workspaceId, to);
    if (held !== null && held._id !== root._id) await removeReplaced(ctx, held);
    const parentId = await standFolders(ctx, workspaceId, chain, now);
    await ctx.db.patch(root._id, { path: to, name: nameOf(to), parentId, observedAt: now });
    for (const row of below) if (row.path !== undefined) await ctx.db.patch(row._id, { path: `${to}${row.path.slice(from.length)}`, observedAt: now });
    await refreshSnapshot(ctx, workspaceId);
    return { kind: root.kind };
  });
}

/** Where a trash at `now` puts `path`. */
export const trashedAt = (path: string, now: number) => `.context/trash/${new Date(now).toISOString().replace(/[:.]/g, "-")}/${path}`;

/** Put `path` in the trash, as `moveRows` moves one. Answers where it went. */
export async function trashRows(t: Pick<TestConvex, "run">, workspaceId: Ws, path: string, now = Date.now()): Promise<string> {
  const to = trashedAt(path, now);
  await moveRows(t, workspaceId, path, to, now);
  return to;
}

/** A person's move, made by the object: the rows, then the audit line and what follows the path. */
export async function objectMoved(t: Runner, workspaceId: Ws, actorUserId: Id<"users">, from: string, to: string): Promise<void> {
  const { kind } = await moveRows(t, workspaceId, from, to);
  await t.mutation(internal.functions.objectRowsMirror.tree, { workspaceId, moves: [{ kind, from, to }], trash: false, at: Date.now(), asked: { actorUserId, action: "move", files: 1 } });
  await t.mutation(internal.functions.smallData.recordForwarding, { workspaceId, moves: [{ from, to, kind: kind === "folder" ? "folder" : "note" }], now: Date.now() });
}

/** A person's trash, made by the object. Answers where it went. */
export async function objectTrashed(t: Runner, workspaceId: Ws, actorUserId: Id<"users">, path: string): Promise<string> {
  const now = Date.now();
  const to = trashedAt(path, now);
  const { kind } = await moveRows(t, workspaceId, path, to, now);
  await t.mutation(internal.functions.objectRowsMirror.tree, { workspaceId, moves: [{ kind, from: path, to }], trash: true, at: now, asked: { actorUserId, action: "trash", files: 1 } });
  return to;
}
