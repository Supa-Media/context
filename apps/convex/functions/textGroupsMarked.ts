/**
 * The workspaces a group chat's turn may take somebody off something in, for Tex's own ask of them (`roster:
 * {workspacesOf}`, `lib/gatewayRoutes/agentTextGroupRoster.ts`): the pinned one, for a chat with a home
 * (`lib/textGroupHome.ts`). A chat with no home yet makes one under a fresh name, which nobody was on before.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { sealedPin } from "./lib/textGroupHome";

export const turnWorkspaces = internalQuery({
  args: { groupKey: v.string() },
  returns: v.array(v.id("workspaces")),
  handler: async (ctx, { groupKey }) => {
    const chat = await ctx.db
      .query("textGroups")
      .withIndex("by_key", (q) => q.eq("groupKey", groupKey))
      .unique();
    if (chat?.homeWords === undefined) return [];
    const pinned = await sealedPin(ctx);
    return pinned === null ? [] : [pinned];
  },
});
