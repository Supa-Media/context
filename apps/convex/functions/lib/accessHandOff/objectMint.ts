/**
 * A grant the control plane mints itself (the app's own sign-in, a phone's
 * cards key) for a person whose connections are decided in their object
 * (`docs/decisions/identity-and-access/access-in-objects.md`). The mint is an
 * action, so it can reach the object: the tokens name the person object
 * (`cat1.<personalWorkspaceId>.…`), Convex makes the grant row written behind
 * (its id is the connection's, and the mint's own checks run as always), and
 * the object then keeps the connection. If the object does not take it, the
 * row is revoked and the mint fails, so no token is handed out that the
 * authority does not hold.
 */

import { ConvexError } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { objectToken } from "../../../../mcp/src/workspaceStore/access.js";
import { consoleWorkspaceClient } from "../workspaceObjects/door";

/** 32 random bytes, base64url: the secret a token naming its object carries. */
export function objectSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The person's personal workspace when their connections are decided in its object, else `null`. */
export async function switchedPerson(ctx: ActionCtx, userId: Id<"users">): Promise<Id<"workspaces"> | null> {
  const person = await ctx.runQuery(internal.functions.accessConnections.personOf, { userId });
  return person !== null && "access" in person && person.access === "object" ? person.personalWorkspaceId : null;
}

/** Who is signed in, with `switchedPerson`'s answer for them, in one trip. `null` without a live session. */
export async function signedInPerson(ctx: ActionCtx): Promise<{ userId: Id<"users">; sessionId: Id<"authSessions">; personal: Id<"workspaces"> | null } | null> {
  const person = await ctx.runQuery(internal.functions.accessConnections.personOf, { signedIn: true });
  if (person === null || !("userId" in person)) return null;
  return { userId: person.userId, sessionId: person.sessionId, personal: person.home !== null && person.home.access === "object" ? person.home.personalWorkspaceId : null };
}

/** An access and a refresh token naming `personalWorkspaceId`'s object. */
export function objectPair(personalWorkspaceId: Id<"workspaces">): { accessToken: string; refreshToken: string } {
  return { accessToken: objectToken("access", personalWorkspaceId, objectSecret()), refreshToken: objectToken("refresh", personalWorkspaceId, objectSecret()) };
}

type Put = (rows: unknown[]) => Promise<unknown>;
export type OpenConnections = (ctx: ActionCtx, personalWorkspaceId: Id<"workspaces">) => Put | null;
function connectionsPut(ctx: ActionCtx, personalWorkspaceId: Id<"workspaces">, options: { ticketAhead?: (settled: Promise<void>) => void; timeoutMs?: number } = {}): Put | null {
  const client = consoleWorkspaceClient(ctx, personalWorkspaceId, { caller: "objectMint", ...options }) as unknown as { access?: { connections?: { put?: Put } } } | null;
  return client?.access?.connections?.put ?? null;
}
const openConnections: OpenConnections = (ctx, personalWorkspaceId) => connectionsPut(ctx, personalWorkspaceId);
/** The same door, giving each call up after `timeoutMs`. */
export const openConnectionsWithin = (timeoutMs: number): OpenConnections => (ctx, personalWorkspaceId) => connectionsPut(ctx, personalWorkspaceId, { timeoutMs });

/** Whether the object took this connection. Never throws. */
export async function putConnection(ctx: ActionCtx, personalWorkspaceId: Id<"workspaces">, row: unknown, open: OpenConnections): Promise<boolean> {
  try {
    const put = row === null ? null : open(ctx, personalWorkspaceId);
    const answer = put === null ? null : await put([row]);
    return answer !== null && typeof answer === "object" && typeof (answer as { error?: unknown }).error !== "string";
  } catch {
    return false;
  }
}

/**
 * The door to `personalWorkspaceId`'s connections with its ticket already on its way, so the grant's row and the ticket
 * are made at the same time. Only for a caller already known to be that person. `settled` is waited on when the grant is
 * refused, so nothing is left running; the ticket then expires unused.
 */
export function openConnectionsAhead(ctx: ActionCtx, personalWorkspaceId: Id<"workspaces">): { open: OpenConnections; settled: Promise<void> } {
  let settled: Promise<void> = Promise.resolve();
  const put = connectionsPut(ctx, personalWorkspaceId, {
    ticketAhead: (ticket) => {
      settled = ticket;
    },
  });
  return { open: () => put, settled };
}

/** Give the object the grant Convex just wrote behind, or revoke it and fail the mint. */
export async function keepConnection(
  ctx: ActionCtx,
  personalWorkspaceId: Id<"workspaces">,
  grantId: Id<"oauthGrants">,
  userId: Id<"users">,
  open: OpenConnections = openConnections,
  /** The grant as the object keeps it, where the mutation that made it answered it; read here otherwise. */
  connection?: unknown,
): Promise<void> {
  const row = connection ?? await ctx.runQuery(internal.functions.accessConnections.connectionOf, { grantId });
  if (await putConnection(ctx, personalWorkspaceId, row, open)) return;
  const failedMintHash = (row as { tokenHash?: unknown } | null)?.tokenHash;
  if (typeof failedMintHash === "string") await ctx.runMutation(internal.functions.accessMirror.apply, {
    failedMintHash,
    workspaceId: personalWorkspaceId,
    change: { op: "revoke_connection", grantId: String(grantId), at: Date.now(), by: String(userId) },
  });
  throw new ConvexError({ code: "CONNECTION_NOT_KEPT", message: "Could not connect right now. Try again." });
}
