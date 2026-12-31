/**
 * What Tex's own scheduled turns share: the nightly dream (`dreams/`) and the
 * daytime check-in (`heartbeats/`). Each runs as the person, in their personal
 * workspace, under a short-lived grant for its own first-party client, never
 * the texting grant, which the next text replaces.
 *
 * Everything that could have changed since a job was armed is asked again at
 * the moment it is handed out (`texJobWorkspace`): whether the phone is still
 * linked and not paused ("This wasn't me"), and whether the person still owns
 * the personal workspace it runs in.
 */

import { v } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { phoneSignInPaused } from "./emailProof";
import { getMembership } from "./workspaceAuth";
import { removalsOf } from "./accessHandOff/connection";
import { forgetGrantResolveCache } from "./controlPlane/grantCacheRows";

/** A token pair minted by the calling action: hashes only, never the plaintext. */
export type MintedToken = { hashedAccessToken: string; hashedRefreshToken: string };

/** The row a mint wrote; `fresh` when it was made for it, not used again. */
export type HeldGrant = { grantId: Id<"oauthGrants">; fresh: boolean };

/** A grant just ended, and the hash of the token it held. */
export type EndedGrant = { grantId: Id<"oauthGrants">; tokenHash: string };
export const endedGrants = v.array(v.object({ grantId: v.id("oauthGrants"), tokenHash: v.string() }));

/** The personal workspace the person still owns and texts from, or null. */
export async function texJobWorkspace(
  ctx: MutationCtx,
  userId: Id<"users">,
  workspaceId: Id<"workspaces">,
): Promise<Id<"workspaces"> | null> {
  const link = await ctx.db
    .query("phoneLinks")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  if (link === null || (await phoneSignInPaused(ctx, userId))) return null;
  const workspace = await ctx.db.get(workspaceId);
  if (workspace === null || workspace.kind !== "personal" || workspace.createdBy !== userId) return null;
  const membership = await getMembership(ctx, workspaceId, userId);
  return membership?.role === "owner" ? workspaceId : null;
}

/**
 * A grant for `clientId` on the person's personal workspace, holding this token. One run, one row: a row whose token is
 * still live belongs to a run still going, whose reads and saves a replaced token would refuse partway (SB-105), so only
 * a row whose token has ended is used again.
 */
export async function applyTexJobGrant(
  ctx: MutationCtx,
  args: {
    clientId: string;
    userId: Id<"users">;
    workspaceId: Id<"workspaces">;
    scopes: string[];
    token: MintedToken;
    expiresAt: number;
    now: number;
  },
): Promise<HeldGrant> {
  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", args.workspaceId).eq("userId", args.userId))
    .collect();
  const over = grants.filter(
    (grant) => grant.clientId === args.clientId && grant.status === "active" && (grant.accessTokenExpiresAt ?? 0) <= args.now,
  );
  // One still waiting to end in the person's object would end the new run with it.
  const ending = over.length === 0 ? null : await removalsOf(ctx, over);
  const reusable = over.find((grant) => ending?.has(grant._id) !== true);
  const fields = {
    scopes: args.scopes,
    hashedAccessToken: args.token.hashedAccessToken,
    hashedRefreshToken: args.token.hashedRefreshToken,
    accessTokenExpiresAt: args.expiresAt,
  };
  if (reusable === undefined) {
    const grantId = await ctx.db.insert("oauthGrants", {
      workspaceId: args.workspaceId,
      userId: args.userId,
      clientId: args.clientId,
      ...fields,
      status: "active",
      createdAt: args.now,
    });
    return { grantId, fresh: true };
  }
  await forgetGrantResolveCache(ctx, { hashedAccessToken: reusable.hashedAccessToken });
  await ctx.db.patch(reusable._id, fields);
  return { grantId: reusable._id, fresh: false };
}

/**
 * End the job's grant now: its turn has reported, so its token has nothing left to do. `hashedAccessToken` names the run
 * that ended, and only its grant ends; without one (a Tex that does not say), every live run of the job ends. Answers
 * the rows it ended, for the person's object to hear of (`accessHandOff/jobMint.ts`).
 */
export async function endTexJobGrant(
  ctx: MutationCtx,
  args: { clientId: string; userId: Id<"users">; workspaceId: Id<"workspaces">; hashedAccessToken?: string; now: number },
): Promise<EndedGrant[]> {
  const ended: EndedGrant[] = [];
  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", args.workspaceId).eq("userId", args.userId))
    .collect();
  for (const grant of grants) {
    if (grant.clientId !== args.clientId || grant.status !== "active") continue;
    if (args.hashedAccessToken !== undefined && grant.hashedAccessToken !== args.hashedAccessToken) continue;
    if ((grant.accessTokenExpiresAt ?? 0) > args.now) {
      await forgetGrantResolveCache(ctx, { hashedAccessToken: grant.hashedAccessToken });
      await ctx.db.patch(grant._id, { accessTokenExpiresAt: args.now });
      ended.push({ grantId: grant._id, tokenHash: grant.hashedAccessToken ?? "" });
    }
  }
  return ended;
}

/** The job's first-party client row, made the first time it runs. */
export async function ensureTexJobClient(ctx: MutationCtx, clientId: string, clientName: string): Promise<void> {
  const existing = await ctx.db
    .query("oauthClients")
    .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
    .unique();
  if (existing !== null) return;
  await ctx.db.insert("oauthClients", {
    clientId,
    clientName,
    redirectUris: [],
    hashedClientSecret: null,
    tokenEndpointAuthMethod: "none",
    grantTypes: [],
    responseTypes: [],
    createdAt: Date.now(),
  });
}
