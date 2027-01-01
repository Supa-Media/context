/**
 * Rows left behind in Convex that nothing reads, counted or deleted for good (the owner said yes on 2027-01-01).
 *
 * Removing a table from the schema keeps its rows on the server, so `GONE` names every table that has left it. `FROZEN`
 * is the stopped copy of the file tree and its access rows, which is in every workspace's own object: those tables are
 * still in the schema, and leave it once they are empty. `nodes` is not here yet: an old page link still looks there for
 * its cover (`lib/shares/pageCover.ts` `coverInOldRows`).
 *
 * `oldRows.test.ts` fails if a table still in use is ever named here.
 */

import type { MutationCtx } from "../../_generated/server";

export const GONE = [
  "botHealth", "botLogins", "cloudflareProvisioning", "collaborationFiling", "guestPasses", "meaningRollout", "moveQueue",
  "nodeFactState", "nodeLinks", "nodeMigration", "noteIdCopies", "noteIdLayout", "privacyRowChecks", "rowMoves",
  "scanTickets", "splicedScanRuns", "storageLagSubscribers", "storageMoves", "testAccounts", "texChatMoves", "texDreams",
  "texHeartbeats", "texHousekeeping", "texOldLine", "treeFlips", "treeParents", "workspaceObjectMarks",
  "workspaceObjectOutbox", "workspaceObjectPushFailures", "workspaceObjectPushLeases", "workspaceObjectUnmarked",
] as const;

export const FROZEN = ["nodeAccess", "nodeAccessState", "nodeAccessVersions", "nodeLog", "nodePrivacy", "nodeTreeEdits", "nodeTrees"] as const;

/** Rows one batch deletes, and the most a count says of one table. */
export const OLD_BATCH = 500;
/** Tables whose one row can be close to Convex's 1 MB, by how many of them one transaction may read. */
const LARGE: Partial<Record<(typeof FROZEN)[number], number>> = { nodeAccessState: 5, nodePrivacy: 5 };

const roomFor = (table: string) => LARGE[table as keyof typeof LARGE] ?? OLD_BATCH;
// A table that has left the schema has no type; its rows are still there by name.
const some = (ctx: MutationCtx, table: string, count: number) => ctx.db.query(table as "nodeTrees").take(count);

/** How many rows each table holds, up to what one look may read: a number that reaches it is "at least". */
export async function countOldRows(ctx: MutationCtx): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of [...GONE, ...FROZEN]) {
    const found = (await some(ctx, table, roomFor(table))).length;
    if (found > 0) counts[table] = found;
  }
  return counts;
}

/** Deletes one batch of the first table that still has rows, and says which; `null` once all are empty. */
export async function deleteOldRows(ctx: MutationCtx): Promise<{ table: string; deleted: number } | null> {
  for (const table of [...GONE, ...FROZEN]) {
    const rows = await some(ctx, table, roomFor(table));
    if (rows.length === 0) continue;
    for (const row of rows) await ctx.db.delete(row._id);
    return { table, deleted: rows.length };
  }
  return null;
}
