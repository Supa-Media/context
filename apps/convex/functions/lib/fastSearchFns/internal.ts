/** The handlers behind `functions/fastSearch.ts`: what reads, releases and forgets a workspace's old search database. */

import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { FAST_SEARCH_GENERATION } from "../fastSearch";
import { bindingFor } from "./helpers";

export async function bindingForWorkspaceHandler(
  ctx: QueryCtx,
  args: { workspaceId: Id<"workspaces"> },
): Promise<Doc<"searchIndexes"> | null> {
  return await bindingFor(ctx, args.workspaceId);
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

/** Far past the workspaces there are, and inside one mutation's reads and schedules. */
const MAX_OLD_INDEXES = 400;
/** Cloudflare allows 1,200 calls in five minutes, and each delete opens the credential first. */
const BETWEEN_DELETES_MS = 500;

/**
 * Delete every workspace's old search database (D1) and old meaning index (Vectorize) for good (Dev2, 2027-01-01).
 *
 * Nothing fills or reads either: each workspace's own object answers both searches. Each remote copy goes before what
 * names it, and one whose delete failed keeps its row, so running this again tries the rest. The owner's switch for
 * search by meaning is the same row as the old index's name and is left as it was. A database whose old replay lines
 * were never copied out, or one from before they were ours, is counted and kept. Counts only: a public log prints them.
 */
export async function releaseEveryOldIndexHandler(
  ctx: MutationCtx,
  args: { remove: boolean },
): Promise<{ databases: number; meaningIndexes: number; rowsOnly: number; keptForHistory: number; keptNotOurs: number }> {
  const counts = { databases: 0, meaningIndexes: 0, rowsOnly: 0, keptForHistory: 0, keptNotOurs: 0 };
  let after = 0;
  for (const row of await ctx.db.query("searchIndexes").take(MAX_OLD_INDEXES)) {
    if (row.databaseId === undefined) {
      counts.rowsOnly += 1;
      if (args.remove) await ctx.db.delete(row._id);
    } else if (row.generation !== FAST_SEARCH_GENERATION) {
      counts.keptNotOurs += 1;
    } else if (row.historyCopiedAt === undefined) {
      counts.keptForHistory += 1;
    } else {
      counts.databases += 1;
      if (!args.remove) continue;
      await ctx.db.patch(row._id, { optedIn: false, optedOut: undefined, status: "releasing", updatedAt: Date.now() });
      await ctx.scheduler.runAfter((after += BETWEEN_DELETES_MS), internal.functions.fastSearchProvision.releaseIndex, {
        workspaceId: row.workspaceId,
      });
    }
  }
  for (const row of await ctx.db.query("meaningIndexes").take(MAX_OLD_INDEXES)) {
    if (row.indexName === undefined) continue;
    counts.meaningIndexes += 1;
    if (!args.remove) continue;
    await ctx.scheduler.runAfter((after += BETWEEN_DELETES_MS), internal.functions.meaningProvision.releaseMeaningIndex, {
      workspaceId: row.workspaceId,
    });
  }
  return counts;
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
