/** Pending access given to a row as it is born, for a test that starts from Convex's own rows: no product code does it. */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { SNAPSHOT_MAX_ROWS } from "../../functions/lib/nodes/accessBackfill";
import { PENDING_TTL_MS } from "../../functions/lib/nodes/pendingAccess";

/** The most pending entries one workspace holds; past it a new one is refused (`PENDING_FULL`). */
export const PENDING_MAX = 100;

/**
 * Gives a row inserted at a path the access that was asked for it before it existed, and drops that entry.
 * Called by `convexNodeTable.insert` for every new row, in the mutation that inserts it. An entry of the other
 * kind is left for the row of its kind; an expired one is dropped unapplied.
 *
 * Applied to the snapshot too (when there is one): the snapshot is what readers read, and a row missing from it
 * would be judged by its folder. The version does not move: no rule the gateway holds has changed, only a row
 * born where the rules already said.
 */
export async function applyPendingAccess(
  ctx: MutationCtx,
  workspaceId: Id<"workspaces">,
  row: { id: Id<"nodes">; path: string; kind: "file" | "folder"; noteId: string },
  now: number,
): Promise<void> {
  const state = await ctx.db
    .query("nodeAccessState")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  const entry = state?.pending?.find((pending) => pending.path === row.path);
  if (state === null || entry === undefined || entry.kind !== row.kind) return;
  const remaining = (state.pending ?? []).filter((pending) => pending.path !== row.path);
  if (entry.at < now - PENDING_TTL_MS) {
    await ctx.db.patch(state._id, { pending: remaining });
    return;
  }
  await ctx.db.patch(row.id, { access: { base: entry.base } });
  let snapshot = state.snapshot;
  if (snapshot !== undefined) {
    const next = [...snapshot, { path: row.path, noteId: row.noteId, kind: row.kind, base: entry.base, grantees: [] }];
    snapshot = next.length > SNAPSHOT_MAX_ROWS ? undefined : next;
  }
  await ctx.db.patch(state._id, { pending: remaining, snapshot });
}
