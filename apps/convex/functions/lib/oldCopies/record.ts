/** A workspace's old-copies record (`functions/oldCopies.ts`): what was hidden, and what its owner chose. */

import type { Id } from "../../../_generated/dataModel";
import type { QueryCtx } from "../../../_generated/server";

export async function hideRecord(ctx: QueryCtx, workspaceId: Id<"workspaces">) {
  return await ctx.db
    .query("oldCopyHides")
    .withIndex("by_workspace", (q) => q.eq("workspaceId", workspaceId))
    .unique();
}
