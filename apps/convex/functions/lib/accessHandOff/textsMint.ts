/**
 * The session one of a person's own Tex turns runs under where no text just came in from their phone: the app's chat with
 * Tex, a job's next part, a run answering their mail. Their person object opens it (`apps/mcp/src/workspaceStore/personTexting.js`
 * `openFor`), as it does a text's, so the session is built from the one list of workspaces that object keeps.
 *
 * Convex decides whether they get one (`textLinks.ts` `keepTextsGrantForUser`) and keeps its copy of the grant, which every
 * control-plane route that takes the token resolves it from. A person not on their object yet gets a token Convex answers.
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { textingPhoneHash } from "../../../../mcp/src/texts/textingPhone.js";
import { objectToken } from "../../../../mcp/src/workspaceStore/access.js";
import { hashToken } from "../crypto";
import { GATEWAY_SECRET_ENV_VAR, json, randomOpaqueToken } from "../gatewayAuth";
import { consoleWorkspaceClient } from "../workspaceObjects/door";
import { answerable, objectSecret, switchedPerson } from "./objectMint";

/** How long the object may take each time, asked twice, with a push of 8 seconds at most between: Tex gives up at 30. */
const OPEN_TIMEOUT_MS = 4_000;

/** What a mint is made of before its person is known. The secret is never stored. */
export interface TextsSecret {
  secret: string;
  hashedAccessToken: string;
  hashedRefreshToken: string;
}

export async function textsSecret(): Promise<TextsSecret> {
  const secret = objectSecret();
  // The refresh hash is of a value nobody was given: a texting grant has no refresh token.
  return { secret, hashedAccessToken: await hashToken(`cat_${secret}`), hashedRefreshToken: await hashToken(`unissued_${randomOpaqueToken(32)}`) };
}

/** The token of `userId`'s own texting session, opened before anything is kept here: for a run about to be claimed under it. */
export async function textsAhead(ctx: ActionCtx, userId: Id<"users">, expiresAt: number): Promise<{ accessToken: string; hashes: { hashedAccessToken: string; hashedRefreshToken: string } } | null> {
  const { secret, ...hashes } = await textsSecret();
  const accessToken = await openTexts(ctx, await switchedPerson(ctx, userId), userId, { secret, ...hashes }, expiresAt);
  return accessToken === null ? null : { accessToken, hashes: { ...hashes, hashedAccessToken: await hashToken(accessToken) } };
}

type Opened = { status?: string };
type Texting = { openFor?: (ask: Record<string, unknown>) => Promise<Opened | null> };

/**
 * The token to answer with, once the object of `personal` holds its session; null when it does not, and nobody is to be
 * given it. An object with no record of this person's texting, or an old one, is sent it and asked again.
 * A text's session names its `phone`, which the object must hold: so unlinking it ends every session it opened.
 */
export async function openTexts(ctx: ActionCtx, personal: Id<"workspaces"> | null, userId: Id<"users">, mint: TextsSecret, expiresAt: number, phone?: string): Promise<string | null> {
  if (personal === null) return answerable(null) ? `cat_${mint.secret}` : null;
  const token = objectToken("access", personal, mint.secret);
  // A hash that could not be made is null, which no record holds.
  const named = phone === undefined ? {} : { phoneHash: await textingPhoneHash(process.env[GATEWAY_SECRET_ENV_VAR], phone) };
  const ask = { userId: String(userId), ...named, tokenHash: await hashToken(token), refreshHash: mint.hashedRefreshToken, expiresAt, at: Date.now() };
  const opened = async () => {
    const client = consoleWorkspaceClient(ctx, personal, { caller: "textsMint", timeoutMs: OPEN_TIMEOUT_MS }) as unknown as { access?: { texting?: Texting } } | null;
    return (await client?.access?.texting?.openFor?.(ask).catch(() => null))?.status === "linked";
  };
  if (await opened()) return token;
  await ctx.runAction(internal.functions.textingObjects.push, { workspaceId: personal }).catch(() => null);
  if (await opened()) return token;
  console.error(JSON.stringify({ event: "texts_session_not_kept" }));
  return null;
}

/** The answer when the object did not take it: Tex tries again, as for a chat's (`chatMint.ts`). */
export const textsNotKept = (): Response => json({ error: "connection_not_kept" }, 503);
