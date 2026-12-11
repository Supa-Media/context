/**
 * Grants for one run of a bot on Cloudflare (SUPA-208). Registrations only; the logic is in `lib/botRunGrants.ts`
 * and the routes in `lib/gatewayRoutes/botRunGrants.ts`.
 */

import { v } from "convex/values";
import { internalMutation } from "./lib/rowWatch/mutations";
import { endBotRunGrantHandler, mintBotRunGrantHandler } from "./lib/botRunGrants";

export const mintBotRunGrant = internalMutation({
  args: {
    workspaceId: v.string(),
    owner: v.string(),
    bot: v.string(),
    botName: v.string(),
    token: v.object({ hashedAccessToken: v.string(), hashedRefreshToken: v.string() }),
  },
  returns: v.union(v.null(), v.object({ grantId: v.id("oauthGrants"), expiresAt: v.number() })),
  handler: mintBotRunGrantHandler,
});

export const endBotRunGrant = internalMutation({
  args: { workspaceId: v.string(), owner: v.string(), bot: v.string() },
  returns: v.union(v.literal("ended"), v.literal("none"), v.literal("unknown")),
  handler: endBotRunGrantHandler,
});
