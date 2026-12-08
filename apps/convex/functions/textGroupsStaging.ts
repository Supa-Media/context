/**
 * Staging Tex's simulated group chats, the test-only `textGroups` rows marked `staging` (`lib/stagingPersona.ts`
 * `stagingBodyIsSimulatedGroup`; Billy's condition 2, 2026-12-06). `purge` removes them, a hundred a run, and touches
 * no other row: every real chat's row has no `staging`.
 */
import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation } from "./lib/rowWatch/mutations";
import { stagingChatRowHolds } from "./lib/stagingChat";

export const purge = internalMutation({
  args: {},
  returns: v.object({ removed: v.number(), more: v.boolean() }),
  handler: async (ctx) => {
    const rows = await ctx.db.query("textGroups").withIndex("by_staging", (q) => q.eq("staging", true)).take(101);
    for (const row of rows.slice(0, 100)) await ctx.db.delete(row._id);
    return { removed: Math.min(rows.length, 100), more: rows.length > 100 };
  },
});

/**
 * Whether the group row with this key is a simulated group's, marked `staging` when `/agent-texts/group` let it in
 * (`lib/stagingPersona.ts` `stagingBodyIsSimulatedGroupRow`). A real chat's row, or no row, is not. With `heldBy`,
 * also staging-only for that user (`lib/stagingChat.ts` `stagingChatRowHolds`), as a home sign-in asks.
 */
export const isStagingGroup = internalQuery({
  args: { groupKey: v.string(), heldBy: v.optional(v.string()) },
  returns: v.boolean(),
  handler: async (ctx, { groupKey, heldBy }) => {
    const row = await ctx.db.query("textGroups").withIndex("by_key", (q) => q.eq("groupKey", groupKey)).first();
    if (heldBy !== undefined) return row !== null && stagingChatRowHolds(row, heldBy);
    return row?.staging === true;
  },
});
