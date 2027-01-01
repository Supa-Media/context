/**
 * The `meaningIndexes` row's life: turned on, set up, turned off, forgotten.
 *
 * The same discipline as `lib/fastSearchFns/`: the row is the only handle on a
 * remote index, so it outlives the index rather than the other way round.
 * Turning off marks the row `releasing` and schedules the delete; the row goes
 * only once Cloudflare confirms the index is gone.
 */

import type { Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { internal } from "../../../_generated/api";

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

/**
 * Why an index is being turned off, which decides what is left afterwards:
 *
 *  - `owner`: they switched it off. The row stays, ending at `off`, so "on
 *    for everyone" never turns it back on.
 *  - `storage`: the bucket it was built from went away or changed. The index
 *    goes; the row goes too unless the owner had switched it off, so a
 *    reconnected workspace is picked up again by the rollout.
 *  - `workspace`: the workspace is being deleted. Nothing is kept.
 */
export type MeaningOffReason = "owner" | "storage" | "workspace";

/**
 * Turn it off. With no index yet there is nothing remote to delete and the row
 * ends now; otherwise it serves nothing from this moment and the delete is
 * scheduled.
 */
export async function disableMeaningHandler(
  ctx: MutationCtx,
  args: { workspaceId: Id<"workspaces">; reason?: MeaningOffReason },
): Promise<{ releasing: boolean }> {
  const reason = args.reason ?? "workspace";
  const now = Date.now();
  const row = await meaningRowFor(ctx, args.workspaceId);
  if (row === null) {
    if (reason !== "owner") return { releasing: false };
    // Off before "on for everyone" reached this workspace: recorded, so it never does.
    await ctx.db.insert("meaningIndexes", {
      workspaceId: args.workspaceId,
      enabled: false,
      optedOut: true,
      enabledAt: now,
      status: "off",
      createdAt: now,
      updatedAt: now,
    });
    return { releasing: false };
  }
  const optedOut = reason === "owner" || (reason === "storage" && row.optedOut === true);
  if (row.indexName === undefined) {
    if (optedOut) {
      await ctx.db.patch(row._id, {
        enabled: false,
        optedOut: true,
        status: "off",
        errorCode: undefined,
        error: undefined,
        updatedAt: now,
      });
    } else {
      await ctx.db.delete(row._id);
    }
    return { releasing: false };
  }
  await ctx.db.patch(row._id, { enabled: false, optedOut, status: "releasing", updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.functions.meaningProvision.releaseMeaningIndex, {
    workspaceId: args.workspaceId,
  });
  return { releasing: true };
}

/**
 * An index confirmed gone: the row is removed, or, where the owner switched it
 * off, kept as `off` with nothing left that names an index. A row that is on
 * stays on and only loses the name: the workspace's object answers the search.
 */
export async function forgetMeaningIndexHandler(
  ctx: MutationCtx,
  args: { workspaceId: Id<"workspaces"> },
): Promise<void> {
  const row = await meaningRowFor(ctx, args.workspaceId);
  if (row === null) return;
  if (row.enabled) {
    await ctx.db.patch(row._id, { indexName: undefined, updatedAt: Date.now() });
    return;
  }
  if (row.optedOut === true) {
    await ctx.db.patch(row._id, {
      status: "off",
      indexName: undefined,
      notesIndexed: undefined,
      notesPending: undefined,
      priorities: undefined,
      errorCode: undefined,
      error: undefined,
      updatedAt: Date.now(),
    });
    return;
  }
  await ctx.db.delete(row._id);
}

