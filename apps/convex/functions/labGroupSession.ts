/**
 * `/agent-texts/lab-group-session` (`lib/gatewayRoutes/labWho.ts`): a Lab test chat's grant in one of the developer's
 * own group chats, for Tex's Worker (`lib/textGroupLabSession.ts`). Only a developer (`labWho.ts` `developer`).
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { developer } from "./labWho";
import { chatKey } from "./lib/accessHandOff/chatConnection";
import { labGroupSession } from "./lib/textGroupLabSession";

export const open = internalMutation({
  args: { hashedAccessToken: v.string(), chat: v.string(), hashedLabToken: v.string(), hashedRefreshToken: v.string(), secret: v.optional(v.string()), expiresAt: v.number() },
  returns: v.any(),
  handler: async (ctx, args) => {
    const userId = await developer(ctx, args.hashedAccessToken);
    if (userId === null) return { status: "refused" };
    return await labGroupSession(ctx, { developer: userId, groupKey: args.chat, key: chatKey({ secret: args.secret, hashedAccessToken: args.hashedLabToken }), hashedRefreshToken: args.hashedRefreshToken, expiresAt: args.expiresAt });
  },
});
