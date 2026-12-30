import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import type { TreePaths } from "../nodes/paths";
import { copyStale } from "../nodes/treeCopyStop";
import { stampFolderOf } from "./bin";

/**
 * A crash can lose the response to ws.write.erase even though its mirror was received.
 * Keep the confirmed subset in the transaction that deletes those exact rows, before
 * a later page can stop the copy. Never infer a receipt from an absent or stale row.
 * The folder still waits for its final answer or the usual settlement proof.
 */
export async function keepEraseReceipts(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  paths: TreePaths,
  removed: readonly { row: Doc<"nodes">; at: number }[],
): Promise<void> {
  if (removed.length === 0 || await copyStale(ctx, workspaceId)) return;
  // The current page belongs to a recently opened claim. Older claims outside
  // the batch stay pending for ordinary settlement, never inferred from absence.
  const claims = await ctx.db.query("trashErasures")
    .withIndex("by_workspace", q => q.eq("workspaceId", workspaceId))
    .order("desc")
    .take(50);
  const pending = new Map(claims
    .filter(claim => claim.objectPending && !claim.mirrorOnly && claim.mirrorKeys?.length)
    .map(claim => [claim.folder, { claim, candidates: new Set(claim.mirrorKeys), receipts: new Set<string>() }]));
  if (!pending.size) return;
  for (const { row, at } of removed) {
    if (!Number.isFinite(at) || row.kind !== "file" || row.goneAt !== undefined || !row.storageKey || (row.objectAt ?? 0) > at) continue;
    const path = await paths.pathOf(row);
    const folder = path === null ? null : stampFolderOf(path);
    const entry = folder === null ? undefined : pending.get(folder);
    if (!entry || at < entry.claim.claimedAt || !entry.candidates.has(row.storageKey)) continue;
    // A second reference anywhere in the workspace, including another trash, protects the key.
    const holders = await ctx.db.query("nodes")
      .withIndex("by_workspace_storageKey", q => q.eq("workspaceId", workspaceId).eq("storageKey", row.storageKey))
      .take(2);
    if (holders.length !== 1 || holders[0]._id !== row._id) continue;
    entry.receipts.add(row.storageKey);
    entry.candidates.delete(row.storageKey);
  }
  for (const { claim, candidates, receipts } of pending.values()) {
    if (!receipts.size) continue;
    await ctx.db.patch(claim._id, { keys: [...new Set([...claim.keys, ...receipts])], mirrorKeys: [...candidates] });
  }
}
