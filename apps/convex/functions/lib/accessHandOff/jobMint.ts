/**
 * The short grant one of Tex's scheduled turns runs under (a routine, a check-in, a night), held by its person's object
 * like every other connection of theirs: the session is then built from the one list of workspaces that object keeps.
 * Convex asks whether the run may start and writes its row, the object keeps the connection, and the token names it.
 * An action, so it can reach the object. A person not switched yet gets a token Convex answers.
 */

import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { randomOpaqueToken } from "../gatewayAuth";
import type { MintedToken } from "../texJobs";
import { keepConnection, objectPair, switchedPerson } from "./objectMint";

type Minted<T> = { status: "granted"; accessToken: string; granted: T } | { status: "refused" } | { status: "not_kept" };

/**
 * `make` writes the grant's row for these hashes, or answers null where the run may not start. `not_kept`: the object
 * did not take it, so the row is revoked and no token is handed out; the caller tries again later.
 */
export async function mintJobGrant<T extends { grantId: Id<"oauthGrants"> }>(ctx: ActionCtx, userId: Id<"users">, make: (token: MintedToken) => Promise<T | null>): Promise<Minted<T>> {
  const personal = await switchedPerson(ctx, userId);
  const accessToken = personal === null ? `cat_${randomOpaqueToken(32)}` : objectPair(personal).accessToken;
  const granted = await make({ hashedAccessToken: await hashToken(accessToken), hashedRefreshToken: await hashToken(`unissued_${randomOpaqueToken(32)}`) });
  if (granted === null) return { status: "refused" };
  if (personal !== null && !(await kept(ctx, personal, granted.grantId, userId))) return { status: "not_kept" };
  return { status: "granted", accessToken, granted };
}

/**
 * Give the object the rows Convex just ended, so their tokens stop there too. One it does not take is revoked in
 * Convex, and ends in the object at its own time.
 */
export async function endJobGrants(ctx: ActionCtx, userId: Id<"users">, grantIds: readonly Id<"oauthGrants">[]): Promise<void> {
  if (grantIds.length === 0) return;
  const personal = await switchedPerson(ctx, userId);
  if (personal !== null) for (const grantId of grantIds) await kept(ctx, personal, grantId, userId);
}

async function kept(ctx: ActionCtx, personal: Id<"workspaces">, grantId: Id<"oauthGrants">, userId: Id<"users">): Promise<boolean> {
  try {
    await keepConnection(ctx, personal, grantId, userId);
    return true;
  } catch {
    return false;
  }
}
