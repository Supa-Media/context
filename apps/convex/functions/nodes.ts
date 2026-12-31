/** Whether a workspace has storage bound (`lib/nodes/treeGate.ts`). Its tree is its workspace object's: nothing here lists it. */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";

/** Whether the workspace has a storage binding (a row, nothing decrypted). A workspace with none has nothing to read. */
export const bound = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.boolean(),
  handler: async (ctx, { workspaceId }): Promise<boolean> => {
    const binding = await ctx.db
      .query("storageBindings")
      .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
      .first();
    return binding !== null;
  },
});
