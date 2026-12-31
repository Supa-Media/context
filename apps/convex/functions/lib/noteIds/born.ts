/**
 * A new workspace is keyed from its first binding, not by the cron later
 * (`noteIds.keepCurrent`, which left a new workspace on path keys for its
 * first 15 to 30 minutes, 2026-10-22).
 *
 * Only a workspace with nothing to copy is born keyed: no tree rows, no tree
 * state and no copy row yet, bound to its own managed bucket, which is new and empty by
 * construction. Its first notes are then written at their id keys from the
 * start (`idLayout.js`, a keyed write with no row creates one). A bucket the
 * person brings may already hold files, which the cron's first pass copies
 * in before it flips, so it is left to that.
 */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { gatewayReachable } from "../workspaceObjects/door";
import { copyRowOf } from "./state";

/** Mark `workspaceId` keyed with nothing left to flip, when it qualifies; whether it did. */
export async function keyIfBornEmpty(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<boolean> {
  if ((await copyRowOf(ctx.db, workspaceId)) !== null) return false;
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
  // Its tree is whole from the start: a keyed workspace is never swept (`nodeSweepDue`), so nothing else would say so,
  // and an unready tree answers every reader "loading".
  // Born on built paths: there is nothing to walk before the switch.
  await ctx.db.insert("nodeTrees", { workspaceId, status: "ready", dirty: false, files: 0, sweptAt: now, paths: "built" });
  await ctx.db.insert("noteIdCopies", {
    workspaceId,
    status: "done",
    runId: 1,
    passSeq: 0,
    files: 0,
    copied: 0,
    failed: 0,
    failures: [],
    updatedAt: now,
    keyedAt: now,
    keyedDoneAt: now,
    // Nothing was keyed before the walks told rows: no recheck owed.
    keyedRecheckAt: now,
    flipped: 0,
  });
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
