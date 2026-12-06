/**
 * Staging Tex's simulated group chats, the test-only `textGroups` rows marked `staging` (`lib/stagingPersona.ts`
 * `stagingBodyIsSimulatedGroup`; Billy's condition 2, 2026-12-06). `purge` removes them, a hundred a run, and touches
 * no other row: every real chat's row has no `staging`.
 */
import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";

export const purge = internalMutation({
  args: {},
  returns: v.object({ removed: v.number(), more: v.boolean() }),
  handler: async (ctx) => {
    const rows = await ctx.db.query("textGroups").withIndex("by_staging", (q) => q.eq("staging", true)).take(101);
    for (const row of rows.slice(0, 100)) await ctx.db.delete(row._id);
    return { removed: Math.min(rows.length, 100), more: rows.length > 100 };
  },
});
