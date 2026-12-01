/**
 * Context's side of Tex's check-in: attention pings, and arming group chats'
 * own looks. Registrations only. When a person's check-ins and pings run is
 * Tex's own schedule's (`lib/texCheckIn.ts`).
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { requestAttentionHandler } from "./lib/attention/ask";
import { armChatLooksHandler } from "./lib/textGroupLooks";

/** Daily (`crons.ts`): a first look for every bound group chat that has none (`lib/textGroupLooks.ts`). */
export const armChatLooks = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => await armChatLooksHandler(ctx, Date.now()),
});

/**
 * An agent asks for the person's attention (`lib/attention/ask.ts`): counted
 * and audited here; the route tells Tex, whose check-in schedule delivers it.
 */
export const requestAttention = internalMutation({
  args: {
    hashedAccessToken: v.string(),
    expectedWorkspaceId: v.string(),
    urgency: v.union(v.literal("emergency"), v.literal("asked"), v.literal("fyi")),
    deliver: v.boolean(),
  },
  returns: v.union(
    v.null(),
    v.object({ status: v.literal("accepted"), userId: v.id("users"), timeZone: v.string() }),
    v.object({ status: v.union(v.literal("limit"), v.literal("held")), timeZone: v.string() }),
    v.object({ status: v.literal("not_texting") }),
  ),
  handler: requestAttentionHandler,
});
