/**
 * What a workspace's first storage binding records about it.
 *
 * Its notes are written at their id keys and live in its workspace object from
 * the start. A bucket the person brings may already hold files, and those are
 * not picked up: nothing written outside the app is.
 */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { gatewayReachable } from "../workspaceObjects/door";

/** Say `workspaceId`'s tree is whole when it holds nothing yet; whether it did. */
export async function keyIfBornEmpty(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  const anyRow = await ctx.db
    .query("nodes")
    .withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId))
    .first();
  if (anyRow !== null) return false;
  const tree = await ctx.db
    .query("nodeTrees")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  if (tree !== null) return false;
  const now = Date.now();
  // Nothing else would say so, and an unready tree answers every reader "loading".
  await ctx.db.insert("nodeTrees", { workspaceId, status: "ready", dirty: false, files: 0, sweptAt: now, paths: "built" });
  return true;
}

/**
 * Whether a workspace with no storage bound had some before its notes lived in objects: a note whose text is in that
 * bucket. Tex's own notes, the only ones a workspace has before its first storage, keep theirs in Tex's store.
 */
async function hasBucketNotes(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  for await (const row of ctx.db.query("nodes").withIndex("by_workspace_path", (q) => q.eq("workspaceId", workspaceId))) {
    if (row.kind === "file" && !row.storageKey?.startsWith("tex/")) return true;
  }
  return false;
}

/** Records a workspace's object as its home at its first storage; whether there is one to open. */
export async function bornOnObject(ctx: MutationCtx, workspaceId: Id<"workspaces">, now: number): Promise<boolean> {
  const workspace = await ctx.db.get(workspaceId);
  // One hosted on somebody's computer has no object of ours, unless its owner asked for one to move into
  // (`lib/workspaces/cloudRoom.ts`), and a deployment with no gateway has none at all.
  const onAMac = workspace?.localServerHash !== undefined && workspace.localCloudAt === undefined;
  if (workspace === null || onAMac || !gatewayReachable()) return false;
  const record = await ctx.db
    .query("workspaceObjectHomes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  // Storage connected again: its notes are where they were.
  if (record?.home === "object") return true;
  if (await hasBucketNotes(ctx, workspaceId)) {
    console.warn(JSON.stringify({ event: "workspace_before_objects", workspaceId }));
    return false;
  }
  if (record === null) await ctx.db.insert("workspaceObjectHomes", { workspaceId, home: "object", since: now, backfilledAt: now });
  // A record from before there was storage says only how far its access had got.
  else await ctx.db.patch(record._id, { home: "object", since: now, backfilledAt: now });
  return true;
}
