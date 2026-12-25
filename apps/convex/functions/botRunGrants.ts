/**
 * Grants for one run of a bot on Cloudflare (SUPA-208). Registrations only; the logic is in `lib/botRunGrants.ts`
 * and the routes in `lib/gatewayRoutes/botRunGrants.ts`. The `Behind` twins are for a person whose connections are
 * decided in their object (`lib/accessHandOff/objectMint.ts`), and refuse anyone else.
 */

import { v } from "convex/values";
import { internalQuery } from "../_generated/server";
import { internalMutation, internalMutationWriteBehind } from "./lib/rowWatch/mutations";
import { botRunOwnerHandler, endBotRunGrantHandler, mintBotRunGrantHandler } from "./lib/botRunGrants";

const mintArgs = {
  workspaceId: v.string(),
  owner: v.string(),
  bot: v.string(),
  botName: v.string(),
  token: v.object({ hashedAccessToken: v.string(), hashedRefreshToken: v.string() }),
  onTex: v.optional(v.boolean()),
  helper: v.optional(v.boolean()),
  long: v.optional(v.boolean()),
};
const minted = v.union(v.null(), v.object({ off: v.literal(true) }), v.object({ grantId: v.id("oauthGrants"), expiresAt: v.number(), workspaceId: v.id("workspaces") }));
const endArgs = { workspaceId: v.string(), owner: v.string(), bot: v.string(), hashedAccessTokens: v.optional(v.array(v.string())) };
const ended = v.object({
  status: v.union(v.literal("ended"), v.literal("none"), v.literal("unknown")),
  grantIds: v.array(v.id("oauthGrants")),
});

export const botRunOwner = internalQuery({
  args: { owner: v.string() },
  returns: v.union(v.null(), v.id("users")),
  handler: botRunOwnerHandler,
});

export const mintBotRunGrant = internalMutation({
  args: mintArgs,
  returns: minted,
  handler: async (ctx, args) => await mintBotRunGrantHandler(ctx, args),
});

export const mintBotRunGrantBehind = internalMutationWriteBehind({
  args: mintArgs,
  returns: minted,
  handler: async (ctx, args) => await mintBotRunGrantHandler(ctx, args, { behind: true }),
});

export const endBotRunGrant = internalMutation({
  args: endArgs,
  returns: ended,
  handler: async (ctx, args) => await endBotRunGrantHandler(ctx, args),
});

export const endBotRunGrantBehind = internalMutationWriteBehind({
  args: endArgs,
  returns: ended,
  handler: async (ctx, args) => await endBotRunGrantHandler(ctx, args, { behind: true }),
});
