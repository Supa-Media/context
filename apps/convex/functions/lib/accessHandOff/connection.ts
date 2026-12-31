/**
 * Removing one connection from the app (`functions/grants.ts` `revokeGrant`) when its person's object decides it.
 *
 * The object is the authority and a mutation cannot call one, so the removal is queued as deletions are
 * (`takeAway.ts`): the object takes it first, Convex's row follows in one transaction with the queue entry, and either
 * side failing leaves the entry to be tried again (`tries.ts`). Until both have it the connection is still listed, with where its
 * removal stands (`removalOf`), so the app never shows as gone something that may still work.
 */

import { v } from "convex/values";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { recordAudit } from "../audit";
import { forgetGrantResolveCache } from "../controlPlane/grantCacheRows";
import { tellChat } from "./chatConnection";
import { objectHolding, personHome } from "./heldGrants";
import type { TakeAwayStep } from "./takeAway";
import { bookTry } from "./tries";

/**
 * How long a new connection its object does not hold is waited for. Convex's row is made first and the object's a
 * moment later (`apps/mcp/src/oauth/objectGrants.js`), so ending only Convex's in between would leave the object's.
 * Past this the object never held it, and there is nothing there to end.
 */
const ARRIVING_MS = 10 * 60 * 1000;

/** More queued entries than one person can have: an entry a connection at most, and a workspace lists 200. */
const MOST_QUEUED = 1000;

/** `removing`: asked for, not finished. `failing`: a try failed or was lost; it is tried again, and still works until one succeeds. */
export const removalValidator = v.optional(v.union(v.literal("removing"), v.literal("failing")));
export type Removal = "removing" | "failing";

async function queuedRemovals(ctx: QueryCtx, userId: Id<"users">): Promise<Doc<"accessTakeAways">[]> {
  const queued = await ctx.db.query("accessTakeAways").withIndex("by_user", (q) => q.eq("userId", userId)).take(MOST_QUEUED);
  return queued.filter((job) => job.kind === "connection");
}

/** Where the removal of each of these connections stands, by grant id. One read a person. */
export async function removalsOf(ctx: QueryCtx, grants: readonly Doc<"oauthGrants">[]): Promise<Map<Id<"oauthGrants">, Removal>> {
  const found = new Map<Id<"oauthGrants">, Removal>();
  for (const userId of new Set(grants.map((grant) => grant.userId))) {
    for (const job of await queuedRemovals(ctx, userId)) {
      if (job.grantId !== undefined) found.set(job.grantId, job.attempt > 0 ? "failing" : "removing");
    }
  }
  return found;
}

/** Convex's row ended, and the record of who ended it. */
export async function endGrantRow(ctx: MutationCtx, grant: Doc<"oauthGrants">, actorId: Id<"users">): Promise<void> {
  await forgetGrantResolveCache(ctx, { grantId: grant._id, hashedAccessToken: grant.hashedAccessToken });
  await ctx.db.patch(grant._id, { status: "revoked", revokedAt: Date.now() });
  // A group chat's grant is ended here, and the turns it signed in are told (`chatConnection.ts`).
  if (grant.texGroup !== undefined) await tellChat(ctx, grant.texGroup.groupId, grant._id);
  await recordAudit(ctx, {
    workspaceId: grant.workspaceId,
    actorUserId: actorId,
    actorClientId: grant.clientId,
    action: "grant.revoked",
    details: { onBehalfOfSelf: grant.userId === actorId },
  });
}

/**
 * Queue the removal when the connection's object decides it, and answer `true`; `false` leaves it to the caller. The
 * caller has checked that `actorId` may remove it. Asked again, the one entry is tried now, from the start of its
 * backoff: a try already scheduled names an attempt that is no longer the entry's, and does nothing.
 */
export async function removeAtObjectFirst(ctx: MutationCtx, grant: Doc<"oauthGrants">, actorId: Id<"users">): Promise<boolean> {
  if ((await objectHolding(ctx, grant)) === null) return false;
  const queued = (await queuedRemovals(ctx, grant.userId)).find((job) => job.grantId === grant._id);
  const id = queued?._id ?? (await ctx.db.insert("accessTakeAways", { kind: "connection", userId: grant.userId, grantId: grant._id, actorId, at: Date.now(), attempt: 0 }));
  if (queued !== undefined && queued.attempt !== 0) await ctx.db.patch(id, { attempt: 0 });
  await bookTry(ctx, id, "connection");
  return true;
}

/** The person object's step, read again on each try: nothing once the connection has ended or gone. */
export async function connectionSteps(ctx: QueryCtx, job: Doc<"accessTakeAways">): Promise<TakeAwayStep[]> {
  const grant = job.grantId === undefined ? null : await ctx.db.get(job.grantId);
  if (grant === null || grant.status !== "active") return [];
  const home = await personHome(ctx, grant.userId);
  if (home === null || home.access === "convex") return [];
  const arriving = Date.now() - grant.createdAt < ARRIVING_MS;
  return [{ scope: "person", workspaceId: home.personalWorkspaceId, home: home.access, grantIds: [String(grant._id)], ...(arriving ? { mustHold: true as const } : {}) }];
}

/** Convex's row, behind the object that took it. */
export async function finishConnection(ctx: MutationCtx, job: Doc<"accessTakeAways">): Promise<void> {
  const grant = job.grantId === undefined ? null : await ctx.db.get(job.grantId);
  if (grant === null || grant.status !== "active") return;
  await endGrantRow(ctx, grant, job.actorId ?? grant.userId);
}
