/**
 * The reconnect guard (`lib/googleConnect/narrowing.ts`): before a connect
 * binds, the account's live row is checked against the new grant. A grant
 * that would take a product away is set aside and the row is told why; any
 * other grant clears that note and binds as before.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { narrowedBy, rowIsWorthKeeping } from "./lib/googleConnect/narrowing";

/**
 * Returns `true` when the connect must bind nothing: the account's live row
 * would lose something it has today. Only rows of the same workspace and
 * Google account are looked at, so a new account, or the same account in
 * somebody else's workspace, is never held back.
 */
export const keepRowIfNarrower = internalMutation({
  args: {
    workspaceId: v.id("workspaces"),
    googleAccountId: v.string(),
    scopes: v.array(v.string()),
    agent: v.boolean(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("googleConnections")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", args.workspaceId))
      .collect();
    const row = rows.find((one) => one.googleAccountId === args.googleAccountId && one.disconnectedAt === undefined);
    if (row === undefined) return false;
    const missing = rowIsWorthKeeping(row) ? narrowedBy(row, args.scopes, args.agent) : [];
    if (missing.length === 0) {
      if (row.narrowedConnect !== undefined) await ctx.db.patch(row._id, { narrowedConnect: undefined });
      return false;
    }
    await ctx.db.patch(row._id, { narrowedConnect: { at: Date.now(), missing } });
    // Products only: never an address, a scope list or a token.
    console.log(
      JSON.stringify({
        event: "google.reconnect_narrower_kept",
        workspaceId: args.workspaceId,
        connectionId: row._id,
        products: missing.map((one) => one.product),
      }),
    );
    return true;
  },
});
