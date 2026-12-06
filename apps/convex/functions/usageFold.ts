/**
 * Fold a finished day's `usageDaily` shard rows back into one row per key.
 *
 * `bump` (`functions/usage.ts`) splits a (day, metric, workspace) counter over
 * up to `USAGE_SHARDS` rows so concurrent reports stop conflicting. That only
 * matters while the day is still being written. Once it is over, the extra
 * rows are pure read cost: the admin usage report and the People page read
 * every row in their window, so a window of split days reads up to eight times
 * the rows, and the report's uncapped read moves toward Convex's per-query
 * document limit. This job adds each past day's shard rows into its shard 0
 * row (stored with no `shard`) and deletes them, so a finished day reads one
 * row per key again, as it did before the split.
 *
 * Totals never change: a shard's count is added to shard 0 in the same
 * transaction that deletes the shard, and every reader already sums every row
 * it finds. Only days before today (UTC) are folded, so it races no live
 * writer except a report that lands just after midnight for yesterday, which
 * Convex's transaction retry settles.
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import { internalMutation } from "./lib/rowWatch/mutations";
import { dayKey } from "./lib/usage";
import { USAGE_SHARDS } from "./usage";

/** Shard rows one pass folds. A full pass schedules the next straight away. */
export const FOLD_BATCH = 500;

export const foldPastShards = internalMutation({
  args: { at: v.optional(v.number()) },
  returns: v.object({ folded: v.number() }),
  handler: async (ctx, args) => {
    const today = dayKey(args.at ?? Date.now());
    let folded = 0;
    for (let shard = 1; shard < USAGE_SHARDS && folded < FOLD_BATCH; shard++) {
      const rows = await ctx.db
        .query("usageDaily")
        .withIndex("by_shard_day", (q) => q.eq("shard", shard).lt("day", today))
        .take(FOLD_BATCH - folded);
      for (const row of rows) {
        const base = await ctx.db
          .query("usageDaily")
          .withIndex("by_day_metric_workspace_shard", (q) =>
            q.eq("day", row.day).eq("metric", row.metric).eq("workspaceId", row.workspaceId).eq("shard", undefined),
          )
          .first();
        if (base === null) {
          await ctx.db.insert("usageDaily", {
            day: row.day,
            metric: row.metric,
            ...(row.workspaceId === undefined ? {} : { workspaceId: row.workspaceId }),
            count: row.count,
            updatedAt: row.updatedAt,
          });
        } else {
          await ctx.db.patch(base._id, {
            count: base.count + row.count,
            updatedAt: Math.max(base.updatedAt, row.updatedAt),
          });
        }
        await ctx.db.delete(row._id);
        folded += 1;
      }
    }
    if (folded >= FOLD_BATCH) {
      await ctx.scheduler.runAfter(0, internal.functions.usageFold.foldPastShards, args);
    }
    return { folded };
  },
});
