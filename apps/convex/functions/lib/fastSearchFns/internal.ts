/** The handlers behind `functions/fastSearch.ts`: what reads, releases and forgets a workspace's old search database. */

import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { FAST_SEARCH_GENERATION, searchProjectionState, type SearchProjectionState } from "../fastSearch";
import { bindingFor } from "./helpers";

export async function bindingForWorkspaceHandler(
  ctx: QueryCtx,
  args: { workspaceId: Id<"workspaces"> },
): Promise<Doc<"searchIndexes"> | null> {
  return await bindingFor(ctx, args.workspaceId);
}

export async function projectionTargetForWorkspaceHandler(
  ctx: QueryCtx,
  args: { workspaceId: Id<"workspaces"> },
): Promise<{ databaseId: string; state: SearchProjectionState } | null> {
  const workspace = await ctx.db.get(args.workspaceId);
  if (workspace === null) return null;
  const binding = await bindingFor(ctx, args.workspaceId);
  const state = searchProjectionState(workspace, binding);
  if (state === null) return null;
  return { databaseId: binding!.databaseId as string, state };
}

/**
 * Let go of this workspace's old search database because its **storage** went away: disconnected, or moved elsewhere.
 *
 * A row with a `databaseId` names a real database holding a copy of this workspace's notes. Deleting the credential row
 * and leaving the copy would keep a customer's notes on our infrastructure after they took their key back. So the row is
 * marked `releasing`, and goes only once the database has (`fastSearchProvision.releaseIndex`). An owner's old `off`
 * stays as their decision.
 *
 * Internal, with no role check of its own: both callers are owner-gated mutations that audit the event themselves.
 */
export async function releaseForStorageHandler(
  ctx: MutationCtx,
  args: { workspaceId: Id<"workspaces"> },
): Promise<{ releasing: boolean }> {
  const existing = await bindingFor(ctx, args.workspaceId);
  if (existing === null) return { releasing: false };

  if (
    existing.generation !== FAST_SEARCH_GENERATION ||
    existing.databaseId === undefined
  ) {
    // Nothing was ever created, so there is nothing to delete. The row goes,
    // unless it is the owner's `off`, which outlives a disconnect.
    if (existing.optedOut !== true) await ctx.db.delete(existing._id);
    return { releasing: false };
  }

  await ctx.db.patch(existing._id, {
    optedIn: false,
    status: "releasing",
    updatedAt: Date.now(),
  });
  await ctx.scheduler.runAfter(
    0,
    internal.functions.fastSearchProvision.releaseIndex,
    { workspaceId: args.workspaceId },
  );
  return { releasing: true };
}

export async function forgetIndexHandler(
  ctx: MutationCtx,
  args: { workspaceId: Id<"workspaces"> },
): Promise<{ forgotten: boolean }> {
  const existing = await bindingFor(ctx, args.workspaceId);
  if (existing === null) return { forgotten: false };
  // Only a row that is actually released.
  if (existing.optedIn || existing.status !== "releasing") {
    return { forgotten: false };
  }
  if (existing.optedOut === true) {
    // The owner's off: the database is gone and the row stays.
    await ctx.db.patch(existing._id, {
      status: "off",
      databaseId: undefined,
      databaseName: undefined,
      schemaVersion: undefined,
      notesIndexed: undefined,
      notesPending: undefined,
      priorities: undefined,
      updatedAt: Date.now(),
    });
    return { forgotten: true };
  }
  await ctx.db.delete(existing._id);
  return { forgotten: true };
}
