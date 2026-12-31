/**
 * A workspace's kind alone, for the sweep that moves each person's Tex into their workspace's object
 * (`texPersonMerge.ts`): only a personal workspace has a one-to-one chat with Tex. Reads no credential.
 */
import { v } from "convex/values";
import { internalQuery } from "../_generated/server";

export const kindOf = internalQuery({
  args: { workspaceId: v.id("workspaces") },
  returns: v.string(),
  handler: async (ctx, { workspaceId }) => (await ctx.db.get(workspaceId))?.kind ?? "gone",
});
