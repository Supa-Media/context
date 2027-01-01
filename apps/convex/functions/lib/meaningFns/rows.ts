/** The workspace object handles searches. This row holds the owner's choice. */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";

export async function meaningRowFor(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  return await ctx.db
    .query("meaningIndexes")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}

/**
 * Record that search by meaning is on for a workspace. Its passages are indexed in the workspace's own object
 * (`apps/mcp/src/workspaceStore/meaningIndex.js`), so there is nothing to build here (SUPA-93).
 *
 * Idempotent: a row that is already on and not `failed` is left alone.
 */
export async function enableMeaningHandler(
  ctx: MutationCtx,
  args: { workspaceId: Id<"workspaces">; by: Id<"users"> },
): Promise<void> {
  const now = Date.now();
  const row = await meaningRowFor(ctx, args.workspaceId);
  if (row !== null && row.enabled && row.status !== "failed") return;
  if ((await ctx.db.get(args.workspaceId)) === null) return;
  if (row === null) {
    await ctx.db.insert("meaningIndexes", {
      workspaceId: args.workspaceId,
      enabled: true,
      enabledBy: args.by,
      enabledAt: now,
      status: "ready",
      createdAt: now,
      updatedAt: now,
    });
    return;
  }
  await ctx.db.patch(row._id, {
    enabled: true,
    enabledBy: args.by,
    optedOut: undefined,
    enabledAt: now,
    status: "ready",
    errorCode: undefined,
    errorCause: undefined,
    error: undefined,
    updatedAt: now,
  });
}

export type MeaningOffReason = "owner" | "storage" | "workspace";

/** An owner's off survives storage changes, but never the deletion of the workspace. */
export async function disableMeaningHandler(
  ctx: MutationCtx,
  args: { workspaceId: Id<"workspaces">; reason: MeaningOffReason },
): Promise<void> {
  const { workspaceId, reason } = args;
  const row = await meaningRowFor(ctx, workspaceId);
  if (reason === "workspace" || (reason === "storage" && !row?.optedOut)) {
    if (row !== null) await ctx.db.delete(row._id);
    return;
  }
  const now = Date.now();
  const off = { enabled: false, optedOut: true, status: "off" as const, updatedAt: now };
  if (row === null) {
    await ctx.db.insert("meaningIndexes", { workspaceId, ...off, enabledAt: now, createdAt: now });
    return;
  }
  await ctx.db.patch(row._id, {
    ...off,
    indexName: undefined,
    notesIndexed: undefined,
    notesPending: undefined,
    priorities: undefined,
    errorCode: undefined,
    errorCause: undefined,
    error: undefined,
    freshenAt: undefined,
  });
}
