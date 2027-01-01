/**
 * The cron that keeps every workspace's icons, emoji and forwarding current
 * (`docs/decisions/app-and-console/convex-small-data.md`), and the walk over
 * workspaces with storage it goes by.
 */

import { v } from "convex/values";
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { workspaceArchived } from "./lib/archivedWorkspaces";
import { planSmallDataSync } from "./lib/smallData/state";

/** Workspaces one run reads: a bound on a loop, not on any deployment we have. */
export const MIGRATION_ROWS = 500;

/** Every workspace with storage, a workspace once however many bindings it has. */
export async function boundWorkspaces(ctx: QueryCtx): Promise<{ ids: Id<"workspaces">[]; truncated: boolean }> {
  const ids: Id<"workspaces">[] = [];
  const seen = new Set<string>();
  let truncated = false;
  for await (const binding of ctx.db.query("storageBindings")) {
    if (seen.has(binding.workspaceId)) continue;
    if (ids.length === MIGRATION_ROWS) {
      truncated = true;
      break;
    }
    seen.add(binding.workspaceId);
    ids.push(binding.workspaceId);
  }
  return { ids, truncated };
}

/**
 * The cron that keeps each workspace's icons, emoji and forwarding current
 * (`crons.ts`).
 */
export const keepCurrent = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now();
    // The binding walk proves storage exists in this mutation. Only inspect
    // accounts for actual work.
    for (const workspaceId of (await boundWorkspaces(ctx)).ids) {
      const sync = await planSmallDataSync(ctx, workspaceId, now);
      if (!sync || (await workspaceArchived(ctx.db, workspaceId))) continue;
      await sync();
    }
    return null;
  },
});
