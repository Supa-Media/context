/**
 * The workspaces a group chat's turn may take somebody off something in, for Tex's own ask of them (`roster:
 * {workspacesOf}`, `lib/gatewayRoutes/agentTextGroupRoster.ts`): a legacy guest chat's own
 * (`lib/textGroupGuests.ts`), one it left people in, and the pinned one for a chat with a home (`lib/textGroupHome.ts`).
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
    if (chat === null) return [];
    const ids = [];
    const guest = chat.guestGroupId !== undefined || chat.guestFolder !== undefined || chat.guestToken !== undefined;
    if (guest && chat.workspaceId !== undefined) ids.push(chat.workspaceId);
    const left = chat.guestLeft?.workspaceId;
    if (left !== undefined && !ids.includes(left)) ids.push(left);
    // A chat with no home yet makes one under a fresh name, which nobody was on before.
    const pinned = chat.homeWords === undefined ? null : await sealedPin(ctx);
    if (pinned !== null && !ids.includes(pinned)) ids.push(pinned);
    return ids;
  },
});
