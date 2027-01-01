/**
 * The tree's access rows and the snapshot readers scan
 * instead of the rows (`nodeAccessState.snapshot`).
 *
 * The rows are the only source of access. An owner's write (`setAccess`,
 * a grant) lands on a row, and `refreshSnapshot` rebuilds
 * the snapshot from the rows as they are. Nothing is derived from a
 * `privacy.md` any more (`docs/decisions/storage-and-credentials/notes-by-id.md`).
 */

import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { scanAccessRows } from "./accessRows.helpers";
import type { AccessRow } from "../../functions/lib/nodes/rowAccess";

/** The most rows the snapshot holds. Past this (or `SNAPSHOT_MAX_BYTES`, which a document also has to fit under) the snapshot is not stored and readers scan the rows. */
export const SNAPSHOT_MAX_ROWS = 4_000;

/** The most bytes of JSON the snapshot may be; a Convex document is capped well above this. */
export const SNAPSHOT_MAX_BYTES = 800_000;

/**
 * The snapshot of the rows as they are: every row that carries a setting or a grant. `undefined` when it is
 * too large to store, and readers scan the rows instead.
 */
export async function snapshotOf(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<AccessRow[] | undefined> {
  const rows = await scanAccessRows(ctx, workspaceId);
  const bytes = JSON.stringify(rows).length;
  if (rows.length > SNAPSHOT_MAX_ROWS || bytes > SNAPSHOT_MAX_BYTES) {
    console.log(JSON.stringify({ event: "access.snapshot_too_large", workspaceId, count: rows.length }));
    return undefined;
  }
  return rows;
}

/** Rebuild the snapshot from the rows as they are, and bump the version: the one refresh after any change to the rows. */
export async function refreshSnapshot(ctx: MutationCtx, workspaceId: Id<"workspaces">): Promise<number> {
  const state = await ctx.db
    .query("nodeAccessState")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  const snapshot = await snapshotOf(ctx, workspaceId);
  const version = (state?.version ?? 0) + 1;
  if (state === null) await ctx.db.insert("nodeAccessState", { workspaceId, version, orphans: [], snapshot, snapshotGranters: true, snapshotDates: true });
  else await ctx.db.patch(state._id, { version, snapshot, snapshotGranters: true, snapshotDates: true });
  await putAccessVersion(ctx, workspaceId, version);
  return version;
}

/** The small version row, kept equal to `nodeAccessState.version` so a version read does not load the snapshot. */
export async function putAccessVersion(ctx: MutationCtx, workspaceId: Id<"workspaces">, version: number): Promise<void> {
  const row = await ctx.db
    .query("nodeAccessVersions")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
  if (row === null) await ctx.db.insert("nodeAccessVersions", { workspaceId, version });
  else if (row.version < version) await ctx.db.patch(row._id, { version });
}
