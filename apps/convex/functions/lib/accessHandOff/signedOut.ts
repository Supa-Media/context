/**
 * Signing out ends the app's own tokens with the session that made them (2026-12-23).
 *
 * A console grant lives an hour and was tied to nothing but its person, so a token copied out of a page kept reading
 * until it expired, after its session was signed out. Each now names its session (`oauthGrants.authSessionId`,
 * `functions/agentGrant.ts`), and whatever deletes a session calls `endSessionGrants` in the same transaction.
 *
 * A read already asks whoever decides the grant about the token every time, so this adds nothing to one: what decides
 * it is told instead. For a person whose connections Convex decides, that is this transaction. For one whose object
 * decides, it is queued as deletions are (`takeAway.ts`), the object first and Convex behind it, tried again until the
 * object has it, a moment after the sign-out.
 *
 * The person's object also stops alerts to the phone that sign-in was on (`apps/mcp/src/workspaceStore/personPhones.js`).
 *
 * Only the ended session's grants: the same person signed in elsewhere keeps theirs, and an AI client's connection is
 * not a sign-in and is taken back on its own.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { forgetGrantResolveCache } from "../controlPlane/grantCacheRows";
import { personHome } from "./heldGrants";
import type { TakeAwayStep } from "./takeAway";
import { bookTry } from "./tries";

/** The app's own client (`functions/agentGrant.ts` `CONSOLE_CLIENT_ID`, which imports what calls this). */
const CONSOLE_CLIENT_ID = "context_console";

/**
 * More than either can be. A mint reuses an expired row before it makes one, and a person may mint 100 an hour
 * (`CONSOLE_MINT_LIMIT`), so a workspace holds about that many of theirs. Reaching it is logged: some would be missed.
 */
const MOST_GRANTS = 500;
const MOST_WORKSPACES = 1000;

/** The session's grants that could still open something. An expired one opens nothing, and its row may be reused. */
async function liveSessionGrants(ctx: QueryCtx, userId: Id<"users">, sessionId: Id<"authSessions">): Promise<Doc<"oauthGrants">[]> {
  const memberships = await ctx.db
    .query("workspaceMembers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(MOST_WORKSPACES);
  const now = Date.now();
  const live: Doc<"oauthGrants">[] = [];
  for (const { workspaceId } of memberships) {
    const grants = await ctx.db
      .query("oauthGrants")
      .withIndex("by_workspace_user_client_status", (q) =>
        q.eq("workspaceId", workspaceId).eq("userId", userId).eq("clientId", CONSOLE_CLIENT_ID).eq("status", "active"),
      )
      .take(MOST_GRANTS);
    if (grants.length === MOST_GRANTS) console.error(JSON.stringify({ event: "signed_out_grants_over", workspaceId }));
    live.push(...grants.filter((grant) => grant.authSessionId === sessionId && (grant.accessTokenExpiresAt ?? 0) > now));
  }
  return live;
}

async function revokeRows(ctx: MutationCtx, grants: Doc<"oauthGrants">[]): Promise<void> {
  for (const grant of grants) {
    await forgetGrantResolveCache(ctx, { grantId: grant._id, hashedAccessToken: grant.hashedAccessToken });
    await ctx.db.patch(grant._id, { status: "revoked", revokedAt: Date.now() });
  }
}

/** End every token `sessionId` made. Called by whatever deletes the session, in its transaction. */
export async function endSessionGrants(ctx: MutationCtx, userId: Id<"users">, sessionId: Id<"authSessions">): Promise<void> {
  const home = await personHome(ctx, userId);
  // The object is told even with no token left: a phone that was idle for an hour still gets alerts until it is.
  if (home === null || home.access !== "object") return await revokeRows(ctx, await liveSessionGrants(ctx, userId, sessionId));
  const id = await ctx.db.insert("accessTakeAways", { kind: "signout", userId, authSessionId: sessionId, at: Date.now(), attempt: 0 });
  await bookTry(ctx, id, "signout");
}

/** The person object's step: the grants still live, read again on each try, and the sign-in whose phone it forgets. */
export async function signedOutSteps(ctx: QueryCtx, job: Doc<"accessTakeAways">): Promise<TakeAwayStep[]> {
  if (job.userId === undefined || job.authSessionId === undefined) return [];
  const home = await personHome(ctx, job.userId);
  if (home === null || home.access === "convex") return [];
  const grants = await liveSessionGrants(ctx, job.userId, job.authSessionId);
  return [{ scope: "person", workspaceId: home.personalWorkspaceId, home: home.access, grantIds: grants.map((grant) => String(grant._id)).sort(), mustHold: true, phones: { signIn: String(job.authSessionId) } }];
}

/** Convex's rows, behind the object that took them. */
export async function finishSignedOut(ctx: MutationCtx, job: Doc<"accessTakeAways">, signedOutIds?: Id<"oauthGrants">[]): Promise<void> {
  if (job.userId === undefined || job.authSessionId === undefined) return;
  if (signedOutIds === undefined) return await revokeRows(ctx, await liveSessionGrants(ctx, job.userId, job.authSessionId));
  // The object already ended these grants. Expiry during the round trip does not undo that,
  // but a row reused by another sign-in now belongs to that sign-in.
  const rows = await Promise.all(signedOutIds.map((id) => ctx.db.get(id)));
  await revokeRows(ctx, rows.filter((grant): grant is Doc<"oauthGrants"> =>
    grant !== null && grant.status === "active" && grant.clientId === CONSOLE_CLIENT_ID &&
    grant.userId === job.userId && grant.authSessionId === job.authSessionId,
  ));
}
