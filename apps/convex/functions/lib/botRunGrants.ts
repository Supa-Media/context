/**
 * Per-run grants for a bot that runs on Cloudflare (SUPA-208): the gateway asks for one when it starts a bot's run
 * and ends it when the run reports, the same shape as Tex's job grants (`texJobGrant.ts`).
 *
 * The run acts as the bot's person, in one workspace where that person is still an owner or editor, through a
 * first-party client of the bot's own (`context_bot_runner_<bot>`), so two of one person's bots running at once never
 * rotate each other's token. The grant carries a normal connector's scopes (read and write, clamped to the person's
 * role there; never private notes) and lives an hour at most, or two on a computer kept for the person's bots (`long`).
 *
 * With `bots.grant-per-run` on for the bot's person, one run is one row, as a Tex job's is (`applyTexJobGrant`, SB-105):
 * a row whose token is still live belongs to a run still going, so only an expired row is used again, and an end that
 * names its tokens ends those alone. Off, a bot has one row: its next grant replaces the last, and any end ends it.
 *
 * Every reason a grant is not handed out (unknown handle, unknown workspace, not a member, a plain member) is the
 * same `null`, so the answer says nothing about which it was.
 *
 * A person whose connections are decided in their object (`lib/accessHandOff/objectMint.ts`) gets the grant written
 * behind it: the `behind` handlers refuse anyone else (`requireSwitched`), and the route hands the row to the object.
 */

import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { requireSwitched } from "../accessConnections";
import { recordAudit } from "./audit";
import { SCOPE_READ, SCOPE_WRITE, clampScopes } from "./consentScopes";
import { forgetGrantResolveCache } from "./controlPlane/grantCacheRows";
import { flagOnFor } from "./featureFlags";
import { resolveAddressedUser } from "./identities";
import { parseInvitee } from "./invitees";
import { getMembership } from "./workspaceAuth";
import type { MintedToken } from "./texJobs";

/** Every bot runner's client id starts with this; the bot's mail name follows. */
export const BOT_RUNNER_CLIENT_PREFIX = "context_bot_runner_";
/**
 * Ends the client id of a bot's helper: `context_bot_runner_<bot>.helper`. A mail name has no dot, so it is never a bot's
 * own, and the gateway's doors that ask "is this the bot?" refuse it (`apps/mcp/src/botRunner/runClient.js`).
 */
const BOT_HELPER_SUFFIX = ".helper";
/** How long one run's grant lives at most. */
export const BOT_RUN_GRANT_TTL_MS = 60 * 60 * 1000;
/**
 * The same for a run on a computer its person keeps for their own bots, which nothing renews there: as long as a cloud
 * run lasts, its refreshes included (docs/decisions/app-and-console/computers.md, "A server only for your bots").
 */
export const LONG_BOT_RUN_GRANT_TTL_MS = 2 * 60 * 60 * 1000;
/** A bot's mail name, as the gateway names it. */
export const BOT_MAIL_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const MAX_BOT_NAME_LENGTH = 64;
/** The most tokens one end names: a run's first and each its refreshes brought. */
export const MAX_ENDED_GRANTS = 8;
/** On for the bot's person: a grant row for each run. */
const GRANT_PER_RUN_FLAG = "bots.grant-per-run";
/** Both on for the bot's person: they may keep a computer for their own bots. */
const DEDICATED_FLAGS = ["bots.own-computers", "bots.dedicated-computers"];
/** On for the bot's person: their bots may run on Tex's system (SUPA-367). */
const BOTS_ON_TEX_FLAG = "bots.on-tex";

/** A normal connector's scopes (`apps/mcp/src/oauth/policy.js` `DEFAULT_REQUESTED_SCOPE`), before the role's clamp. */
const RUN_SCOPES = [SCOPE_READ, SCOPE_WRITE];

export function botRunnerClientId(bot: string, helper = false): string {
  return `${BOT_RUNNER_CLIENT_PREFIX}${bot}${helper ? BOT_HELPER_SUFFIX : ""}`;
}

/** Whether a grant's client is a bot's helper's. */
export function isBotHelperClient(clientId: string): boolean {
  return clientId.startsWith(BOT_RUNNER_CLIENT_PREFIX) && clientId.endsWith(BOT_HELPER_SUFFIX);
}

/** The handle without its `@`, normalized; null for anything that is not a `@name` (an address, a number, junk). */
export function ownerHandle(raw: string): string | null {
  const parsed = parseInvitee(raw);
  return parsed.ok && parsed.invitee.kind === "name" ? parsed.invitee.value : null;
}

/** A display name on one line, at most 64 characters; null when there is none left. */
export function cleanBotName(raw: string): string | null {
  if (raw.length > MAX_BOT_NAME_LENGTH || /[\u0000-\u001f\u007f\u2028\u2029]/.test(raw)) return null;
  const name = raw.replace(/\s+/g, " ").trim();
  return name.length === 0 ? null : name;
}

/** The handle's person, or null. */
export async function botRunOwnerHandler(ctx: QueryCtx, args: { owner: string }): Promise<Id<"users"> | null> {
  return await resolveAddressedUser(ctx, { kind: "name", value: args.owner });
}

/** A workspace named by its id, or by its slug (a plain name, so a public repository can hold it: SUPA-266). */
async function runWorkspace(ctx: QueryCtx, value: string): Promise<Id<"workspaces"> | null> {
  const byId = ctx.db.normalizeId("workspaces", value);
  if (byId !== null && (await ctx.db.get(byId)) !== null) return byId;
  const bySlug = await ctx.db.query("workspaces").withIndex("by_slug", (q) => q.eq("slug", value.replace(/^@/, "").toLowerCase())).unique();
  return bySlug === null ? null : bySlug._id;
}

/** The person and workspace a run may act in: the handle's person, a live owner or editor there. */
async function runSeat(
  ctx: MutationCtx,
  args: { workspaceId: string; owner: string },
): Promise<{ workspaceId: Id<"workspaces">; userId: Id<"users">; role: string } | null> {
  const workspaceId = await runWorkspace(ctx, args.workspaceId);
  if (workspaceId === null) return null;
  const userId = await resolveAddressedUser(ctx, { kind: "name", value: args.owner });
  if (userId === null) return null;
  const membership = await getMembership(ctx, workspaceId, userId);
  if (membership === null || (membership.role !== "owner" && membership.role !== "editor")) return null;
  return { workspaceId, userId, role: membership.role };
}

/** The bot's first-party client row, made the first time it runs; its name follows the bot's latest display name. */
async function ensureRunnerClient(ctx: MutationCtx, clientId: string, clientName: string): Promise<void> {
  const existing = await ctx.db
    .query("oauthClients")
    .withIndex("by_clientId", (q) => q.eq("clientId", clientId))
    .unique();
  if (existing !== null) {
    if (existing.clientName !== clientName) await ctx.db.patch(existing._id, { clientName });
    return;
  }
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

/**
 * `onTex` asks for a run on Tex's system, and answers `{ off: true }` with nothing written unless `bots.on-tex` and
 * `bots.grant-per-run` are both on for the person. Asked before minting: with one row for a bot, a grant minted only to
 * read the flag off its session would replace the token of a run the box has going.
 *
 * `helper` mints for a helper of the bot's, under a client of its own, so the mark is the grant's and no call can drop it.
 *
 * `long` asks for two hours. Given only to a run of the bot's own, with a grant of its own and `bots.dedicated-computers`
 * on for the person; any other ask gets the hour.
 */
export async function mintBotRunGrantHandler(
  ctx: MutationCtx,
  args: { workspaceId: string; owner: string; bot: string; botName: string; token: MintedToken; onTex?: boolean; helper?: boolean; long?: boolean },
  options: { behind?: boolean } = {},
): Promise<{ grantId: Id<"oauthGrants">; expiresAt: number; workspaceId: Id<"workspaces"> } | { off: true } | null> {
  const seat = await runSeat(ctx, args);
  if (seat === null) return null;
  if (options.behind === true) await requireSwitched(ctx, seat.userId);
  const perRun = await flagOnFor(ctx, seat.userId, GRANT_PER_RUN_FLAG);
  if (args.onTex === true && !(perRun && (await flagOnFor(ctx, seat.userId, BOTS_ON_TEX_FLAG)))) return { off: true };
  const helper = args.helper === true;
  const clientId = botRunnerClientId(args.bot, helper);
  const scopes = clampScopes(RUN_SCOPES, seat.role);
  const now = Date.now();
  let long = args.long === true && !helper && perRun;
  for (const flag of DEDICATED_FLAGS) long = long && (await flagOnFor(ctx, seat.userId, flag));
  const expiresAt = now + (long ? LONG_BOT_RUN_GRANT_TTL_MS : BOT_RUN_GRANT_TTL_MS);
  await ensureRunnerClient(ctx, clientId, helper ? `${args.botName}'s helper` : `${args.botName} on Cloudflare`);
  const fields = {
    scopes,
    hashedAccessToken: args.token.hashedAccessToken,
    hashedRefreshToken: args.token.hashedRefreshToken,
    accessTokenExpiresAt: expiresAt,
  };
  // Only ever this bot's own rows; a live one is another run's when each run has its own.
  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", seat.workspaceId).eq("userId", seat.userId))
    .collect();
  const reusable = grants.find(
    (grant) => grant.clientId === clientId && grant.status === "active" && (!perRun || (grant.accessTokenExpiresAt ?? 0) <= now),
  );
  let grantId: Id<"oauthGrants">;
  if (reusable === undefined) {
    grantId = await ctx.db.insert("oauthGrants", {
      workspaceId: seat.workspaceId,
      userId: seat.userId,
      clientId,
      ...fields,
      status: "active",
      createdAt: now,
    });
  } else {
    await forgetGrantResolveCache(ctx, { hashedAccessToken: reusable.hashedAccessToken });
    await ctx.db.patch(reusable._id, fields);
    grantId = reusable._id;
  }
  await recordAudit(ctx, {
    workspaceId: seat.workspaceId,
    actorUserId: seat.userId,
    actorClientId: clientId,
    actorBot: args.botName,
    action: "bot.run",
    details: {},
  });
  return { grantId, expiresAt, workspaceId: seat.workspaceId };
}

export type RunEnd = { status: "ended" | "none" | "unknown"; grantIds: Id<"oauthGrants">[] };

/**
 * End a run's grant now. `hashedAccessTokens` names the run's own tokens, and only their rows end; without it (a gateway
 * that does not say), or with `bots.grant-per-run` off, every live one of the bot's ends, its helpers' too. By token and never by row id: an
 * expired row is used again, so a late end naming the row could end the run that has it now. `unknown`: no such person or
 * workspace; `none`: nothing live to end. `grantIds` are the rows ended, for the route to hand a switched person's object.
 */
export async function endBotRunGrantHandler(
  ctx: MutationCtx,
  args: { workspaceId: string; owner: string; bot: string; hashedAccessTokens?: string[] },
  options: { behind?: boolean } = {},
): Promise<RunEnd> {
  const workspaceId = await runWorkspace(ctx, args.workspaceId);
  if (workspaceId === null) return { status: "unknown", grantIds: [] };
  const userId = await resolveAddressedUser(ctx, { kind: "name", value: args.owner });
  if (userId === null) return { status: "unknown", grantIds: [] };
  if (options.behind === true) await requireSwitched(ctx, userId);
  const clientIds = [botRunnerClientId(args.bot), botRunnerClientId(args.bot, true)];
  const only = args.hashedAccessTokens !== undefined && (await flagOnFor(ctx, userId, GRANT_PER_RUN_FLAG)) ? args.hashedAccessTokens : null;
  const now = Date.now();
  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("userId", userId))
    .collect();
  const grantIds: Id<"oauthGrants">[] = [];
  for (const grant of grants) {
    if (!clientIds.includes(grant.clientId) || grant.status !== "active") continue;
    if (only !== null && (grant.hashedAccessToken === undefined || !only.includes(grant.hashedAccessToken))) continue;
    if ((grant.accessTokenExpiresAt ?? 0) <= now) continue;
    await forgetGrantResolveCache(ctx, { hashedAccessToken: grant.hashedAccessToken });
    await ctx.db.patch(grant._id, { accessTokenExpiresAt: now });
    grantIds.push(grant._id);
  }
  return { status: grantIds.length > 0 ? "ended" : "none", grantIds };
}
