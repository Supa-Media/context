/**
 * A bot's run on Cloudflare (SUPA-208), behind the gateway's secret only (`gatewayRoute`):
 *
 *  - `POST /gateway/bots/run-grant` `{ workspaceId, owner, bot, botName }` →
 *    `{ grant: { accessToken, grantId, expiresAt, workspaceId } | null }`. `workspaceId` in the body may be the workspace's slug, resolved here (SUPA-266). `owner` is the bot's person as a handle (`@seyi` or
 *    `seyi`), `bot` its mail name, `botName` its display name (at most 64 characters). Null for every reason the
 *    person may not be acted for there. `helper: true` mints one for a helper of the bot's, marked as such.
 *  - `POST /gateway/bots/run-end` `{ workspaceId, owner, bot, hashedAccessTokens? }` →
 *    `{ status: "ended" | "none" | "unknown" }`. `hashedAccessTokens` (1 to 8) names the run that ended by its tokens'
 *    hashes, so only that run's grants end; without it, every live one of the bot's.
 *
 * A malformed body is a 400. The plaintext token is made here and returned once; only its hash reaches the database.
 *
 * For a person whose connections are decided in their object, the token names that object and the grant is written
 * behind it, then handed to it (`lib/accessHandOff/objectMint.ts`), as the app's own grants are; ending one hands the
 * object the ended row the same way. A plain write for them is refused by the switch (`workspace_switched`).
 */

import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { answerable, keepConnection, objectPair, switchedPerson } from "../accessHandOff/objectMint";
import { TOKEN_HASH_PATTERN, hashToken } from "../crypto";
import { badRequest, json, randomOpaqueToken, stringField } from "../gatewayAuth";
import { BOT_MAIL_NAME, MAX_ENDED_GRANTS, cleanBotName, ownerHandle } from "../botRunGrants";

function runOf(body: Record<string, unknown>): { workspaceId: string; owner: string; bot: string } | null {
  const workspaceId = stringField(body, "workspaceId");
  const rawOwner = stringField(body, "owner");
  const bot = stringField(body, "bot");
  if (workspaceId === null || workspaceId.length > 64 || rawOwner === null || rawOwner.length > 80) return null;
  if (bot === null || !BOT_MAIL_NAME.test(bot)) return null;
  const owner = ownerHandle(rawOwner);
  return owner === null ? null : { workspaceId, owner, bot };
}

/** The tokens an end names, by hash: undefined when it names none, null for a list that is not one of token hashes. */
function endedTokens(body: Record<string, unknown>): string[] | undefined | null {
  const named = body.hashedAccessTokens;
  if (named === undefined) return undefined;
  if (!Array.isArray(named) || named.length === 0 || named.length > MAX_ENDED_GRANTS) return null;
  return named.every((each) => typeof each === "string" && TOKEN_HASH_PATTERN.test(each)) ? named : null;
}

export async function gatewayBotRunGrantHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const run = runOf(body);
  const rawName = stringField(body, "botName");
  const botName = rawName === null ? null : cleanBotName(rawName);
  if (run === null || botName === null) return badRequest();
  const person = await switchedOwner(ctx, run.owner);
  // A handle that is nobody's is refused by the mint itself, as before; its person's object not answering is asked again.
  if (!answerable(person?.personal ?? null)) {
    const nobody = (await ctx.runQuery(internal.functions.botRunGrants.botRunOwner, { owner: run.owner })) === null;
    return nobody ? json({ grant: null }) : json({ error: "connection_not_kept" }, 503);
  }
  const accessToken = person === null ? `cat_${randomOpaqueToken(32)}` : objectPair(person.personal).accessToken;
  const args = {
    ...run,
    botName,
    ...(body.helper === true ? { helper: true } : {}),
    ...(body.long === true ? { long: true } : {}),
    token: {
      hashedAccessToken: await hashToken(accessToken),
      hashedRefreshToken: await hashToken(`unissued_${randomOpaqueToken(32)}`),
    },
  };
  const granted = person === null
    ? await ctx.runMutation(internal.functions.botRunGrants.mintBotRunGrant, args)
    : await ctx.runMutation(internal.functions.botRunGrants.mintBotRunGrantBehind, args);
  if (granted === null) return json({ grant: null });
  // The object did not take it: the row is revoked, no token is handed out, and the runner tries again next run.
  if (person !== null && !(await kept(ctx, person, granted.grantId))) return json({ error: "connection_not_kept" }, 503);
  return json({ grant: { accessToken, grantId: granted.grantId, expiresAt: granted.expiresAt, workspaceId: granted.workspaceId } });
}

async function kept(ctx: ActionCtx, person: { userId: Id<"users">; personal: Id<"workspaces"> }, grantId: Id<"oauthGrants">): Promise<boolean> {
  try {
    await keepConnection(ctx, person.personal, grantId, person.userId);
    return true;
  } catch {
    return false;
  }
}

/** The handle's person and personal workspace when their connections are decided in its object, else null. */
async function switchedOwner(ctx: ActionCtx, owner: string): Promise<{ userId: Id<"users">; personal: Id<"workspaces"> } | null> {
  const userId = await ctx.runQuery(internal.functions.botRunGrants.botRunOwner, { owner });
  const personal = userId === null ? null : await switchedPerson(ctx, userId);
  return userId === null || personal === null ? null : { userId, personal };
}

export async function gatewayBotRunEndHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const who = runOf(body);
  const hashedAccessTokens = endedTokens(body);
  // A malformed list is refused, never read as "end them all".
  if (who === null || hashedAccessTokens === null) return badRequest();
  const run = { ...who, ...(hashedAccessTokens === undefined ? {} : { hashedAccessTokens }) };
  const person = await switchedOwner(ctx, run.owner);
  if (person === null) return json({ status: (await ctx.runMutation(internal.functions.botRunGrants.endBotRunGrant, run)).status });
  const end = await ctx.runMutation(internal.functions.botRunGrants.endBotRunGrantBehind, run);
  // The object keeps the ended row (it no longer resolves); one it does not take is revoked, which ends it too.
  for (const grantId of end.grantIds) await kept(ctx, person, grantId);
  return json({ status: end.status });
}

/** Both routes, registered behind the gateway's secret by `http.ts`. */
export const BOT_RUN_GATEWAY_ROUTES = [
  ["/gateway/bots/run-grant", gatewayBotRunGrantHandler],
  ["/gateway/bots/run-end", gatewayBotRunEndHandler],
] as const;
