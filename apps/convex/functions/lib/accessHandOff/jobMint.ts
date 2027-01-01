/**
 * The short grant one of Tex's scheduled turns runs under (a routine, a check-in, a night), held by its person's object
 * like every other connection of theirs: the session is then built from the one list of workspaces that object keeps.
 * Convex asks whether the run may start and writes its row, the object keeps the connection, and the token names it.
 * An action, so it can reach the object. A person not switched yet gets a token Convex answers.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { randomOpaqueToken } from "../gatewayAuth";
import type { EndedGrant, MintedToken } from "../texJobs";
import { answerable, objectPair, openConnectionsWithin, putConnection, switchedPerson } from "./objectMint";

type Minted<T> = { status: "granted"; accessToken: string; granted: T } | { status: "refused" } | { status: "not_kept" };

/**
 * How long the object may take to answer, and how often it is asked. Tex waits 30 seconds for its answer, and one
 * person's slow object must not cost another their run.
 */
const PUT_TIMEOUT_MS = 8_000;
const PUT_TRIES = 2;

/**
 * `make` writes the grant's row for these hashes, or answers null where the run may not start. `not_kept`: the object
 * did not take it, so no token is handed out and the caller tries again later. A row made for it goes; one used again is
 * queued to end there, since the object may still answer the token it held before.
 */
export async function mintJobGrant<T extends { grantId: Id<"oauthGrants">; fresh: boolean }>(ctx: ActionCtx, userId: Id<"users">, make: (token: MintedToken) => Promise<T | null>): Promise<Minted<T>> {
  const personal = await switchedPerson(ctx, userId);
  if (!answerable(personal)) return { status: "not_kept" };
  const accessToken = personal === null ? `cat_${randomOpaqueToken(32)}` : objectPair(personal).accessToken;
  const granted = await make({ hashedAccessToken: await hashToken(accessToken), hashedRefreshToken: await hashToken(`unissued_${randomOpaqueToken(32)}`) });
  if (granted === null) return { status: "refused" };
  if (personal !== null && !(await kept(ctx, personal, granted.grantId))) {
    await endBehind(ctx, personal, { grantId: granted.grantId, tokenHash: await hashToken(accessToken) }, userId, granted.fresh ? "drop" : "queue");
    return { status: "not_kept" };
  }
  return { status: "granted", accessToken, granted };
}

/**
 * Give the object the rows Convex just ended, so their tokens stop there too. One it does not take is queued to end
 * there (`connection.ts`), and tried until it has. A row another run already holds again is that run's, and left alone.
 */
export async function endJobGrants(ctx: ActionCtx, userId: Id<"users">, ended: readonly EndedGrant[]): Promise<void> {
  if (ended.length === 0) return;
  const personal = await switchedPerson(ctx, userId);
  if (personal === null) return;
  for (const grant of ended) if (!(await kept(ctx, personal, grant.grantId))) await endBehind(ctx, personal, grant, userId, "queue");
}

async function kept(ctx: ActionCtx, personal: Id<"workspaces">, grantId: Id<"oauthGrants">): Promise<boolean> {
  const row = await ctx.runQuery(internal.functions.accessConnections.connectionOf, { grantId });
  for (let tried = 0; tried < PUT_TRIES; tried += 1) if (await putConnection(ctx, personal, row, openConnectionsWithin(PUT_TIMEOUT_MS))) return true;
  return false;
}

/** What becomes of a row the object missed, while it still holds that token (`accessMirror.ts`). */
async function endBehind(ctx: ActionCtx, personal: Id<"workspaces">, grant: EndedGrant, userId: Id<"users">, missed: "queue" | "drop"): Promise<void> {
  await ctx.runMutation(internal.functions.accessMirror.apply, {
    workspaceId: personal,
    failedMintHash: grant.tokenHash,
    missed,
    change: { op: "revoke_connection", grantId: String(grant.grantId), at: Date.now(), by: String(userId) },
  });
}
