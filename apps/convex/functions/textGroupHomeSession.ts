import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { chatKey } from "./lib/accessHandOff/chatConnection";
import { openHomeSession } from "./lib/textGroupHomeSession";

/** A group chat's home sign-in for its judge (`lib/textGroupHomeSession.ts`); only the hash of its token is kept. */
export const openGroupHomeSession = internalMutation({
  args: { groupKey: v.string(), hashedAccessToken: v.string(), hashedRefreshToken: v.string(), secret: v.optional(v.string()), expiresAt: v.number() },
  handler: async (ctx, args) => await openHomeSession(ctx, { ...args, key: chatKey(args) }),
});
