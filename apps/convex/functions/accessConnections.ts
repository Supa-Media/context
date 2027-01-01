/**
 * The control plane's side of a switched person's AI client connections
 * (decided by the owner, 2026-11-01:
 * `docs/decisions/identity-and-access/access-in-objects.md`). The gateway
 * makes, rotates and revokes them in the person object first
 * (`apps/mcp/src/oauth/objectGrants.js`); this names who is switched, and
 * makes the grant the object is then to keep, written behind it.
 */

import { ConvexError, v } from "convex/values";
import { internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { internalMutationWriteBehind } from "./lib/rowWatch/mutations";
import { noteAgentUse } from "./lib/agentUse";
import { createGrantArgs, createGrantHandler } from "./lib/grants/create";
import { personHome } from "./lib/accessHandOff/heldGrants";
import { CONVEX_ONLY_CLIENTS } from "./lib/accessHandOff/record";
import { connectionRow, signInEndsOf } from "./lib/accessObjects/expected";
import { liveSessionOf } from "./lib/emailProof";
import { getAuthUserId } from "./lib/signedIn";
import { isDesktopShellClient } from "./lib/machineGrant";
import { accessValidator } from "./accessObjectsRows";

const homeValidator = v.object({ personalWorkspaceId: v.id("workspaces"), access: accessValidator });

/**
 * The person a spent code names: their personal workspace and where their access is read from. With `signedIn`, the
 * caller's own session answers instead, and who they are with it, in one trip rather than two: the app's own mint
 * (`agentGrant.ts`) is what every read in the app waits for. Null then means nobody with a live session.
 */
export const personOf = internalQuery({
  args: { userId: v.optional(v.id("users")), signedIn: v.optional(v.literal(true)) },
  returns: v.union(v.null(), homeValidator, v.object({ userId: v.id("users"), sessionId: v.id("authSessions"), home: v.union(v.null(), homeValidator) })),
  handler: async (ctx, args) => {
    if (args.signedIn !== true) return args.userId === undefined ? null : await personHome(ctx, args.userId);
    const userId = await getAuthUserId(ctx);
    const sessionId = userId === null ? null : await liveSessionOf(ctx, userId);
    return userId === null || sessionId === null ? null : { userId, sessionId, home: await personHome(ctx, userId) };
  },
});

/**
 * A grant at the end of a token exchange, written behind its person's object: the membership re-check and the scope
 * clamp (`lib/grants/create.ts`), then the connection row the object is to keep. Refused for anybody whose object does
 * not decide their connections, since nothing would answer its token.
 */
export const createHeld = internalMutationWriteBehind({
  args: createGrantArgs,
  returns: v.object({ grantId: v.id("oauthGrants"), connection: v.any() }),
  handler: async (ctx, args) => {
    const userId = ctx.db.normalizeId("users", args.userId);
    const home = userId === null ? null : await personHome(ctx, userId);
    if (home === null || home.access !== "object" || CONVEX_ONLY_CLIENTS.has(args.clientId)) throw new ConvexError({ code: "NOT_SWITCHED", message: "This person's connections are not held by their object." });
    const grantId = await createGrantHandler(ctx, args);
    // A client signs in to ask something at once, and its asks are answered in the object, which Convex doesn't hear.
    await noteAgentUse(ctx.db, { clientId: args.clientId, userId: userId! }, Date.now());
    const connection = await heldConnection(ctx, grantId);
    if (connection === null) throw new ConvexError({ code: "NOT_FOUND", message: "The grant was not made." });
    return { grantId, connection };
  },
});

/** One grant as its person object keeps it, or `null` (`objectMint.ts` hands it to the object). */
export const connectionOf = internalQuery({
  args: { grantId: v.id("oauthGrants") },
  returns: v.any(),
  handler: async (ctx, { grantId }) => await heldConnection(ctx, grantId),
});

/** One grant as its person object keeps it, or `null`: for a mutation that made it, to answer in the same trip. */
export async function heldConnection(ctx: QueryCtx, grantId: Id<"oauthGrants">) {
  const grant = await ctx.db.get(grantId);
  if (grant === null) return null;
  const client = await ctx.db
    .query("oauthClients")
    .withIndex("by_clientId", (q) => q.eq("clientId", grant.clientId))
    .first();
  return connectionRow(grant, { name: client?.clientName ?? null, machine: client !== null && isDesktopShellClient(client) }, await signInEndsOf(ctx, grant), Date.now());
}

/** Refuses a write behind for anyone whose connections are not decided in their object (the mint's own check). */
export async function requireSwitched(ctx: MutationCtx, userId: Id<"users">): Promise<void> {
  const home = await personHome(ctx, userId);
  if (home === null || home.access !== "object") throw new ConvexError({ code: "NOT_SWITCHED", message: "This person's connections are not held by their object." });
}

