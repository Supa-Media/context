/**
 * Per-run grants for a bot that runs on Cloudflare (SUPA-208): the gateway asks for one when it starts a bot's run
 * and ends it when the run reports, the same shape as Tex's job grants (`texJobGrant.ts`).
 *
 * The run acts as the bot's person, in one workspace where that person is still an owner or editor, through a
 * first-party client of the bot's own (`context_bot_runner_<bot>`), so each bot holds its own grant row: two of one
 * person's bots running at once never rotate each other's token. The grant carries a normal connector's scopes
 * (read and write, clamped to the person's role there; never private notes) and lives an hour at most.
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
import { resolveAddressedUser } from "./identities";
import { parseInvitee } from "./invitees";
import { getMembership } from "./workspaceAuth";
import type { MintedToken } from "./texJobs";

/** Every bot runner's client id starts with this; the bot's mail name follows. */
export const BOT_RUNNER_CLIENT_PREFIX = "context_bot_runner_";
/** How long one run's grant lives at most. */
export const BOT_RUN_GRANT_TTL_MS = 60 * 60 * 1000;
/** A bot's mail name, as the gateway names it. */
export const BOT_MAIL_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const MAX_BOT_NAME_LENGTH = 64;

/** A normal connector's scopes (`apps/mcp/src/oauth/policy.js` `DEFAULT_REQUESTED_SCOPE`), before the role's clamp. */
const RUN_SCOPES = [SCOPE_READ, SCOPE_WRITE];

export function botRunnerClientId(bot: string): string {
  return `${BOT_RUNNER_CLIENT_PREFIX}${bot}`;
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

export async function mintBotRunGrantHandler(
  ctx: MutationCtx,
  args: { workspaceId: string; owner: string; bot: string; botName: string; token: MintedToken },
  options: { behind?: boolean } = {},
): Promise<{ grantId: Id<"oauthGrants">; expiresAt: number; workspaceId: Id<"workspaces"> } | null> {
  const seat = await runSeat(ctx, args);
  if (seat === null) return null;
  if (options.behind === true) await requireSwitched(ctx, seat.userId);
  const clientId = botRunnerClientId(args.bot);
  const scopes = clampScopes(RUN_SCOPES, seat.role);
  const now = Date.now();
  const expiresAt = now + BOT_RUN_GRANT_TTL_MS;
  await ensureRunnerClient(ctx, clientId, `${args.botName} on Cloudflare`);
  const fields = {
    scopes,
    hashedAccessToken: args.token.hashedAccessToken,
    hashedRefreshToken: args.token.hashedRefreshToken,
    accessTokenExpiresAt: expiresAt,
  };
  // One row per person, workspace and bot: this bot's earlier run is replaced, no other bot's is touched.
  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", seat.workspaceId).eq("userId", seat.userId))
    .collect();
  const reusable = grants.find((grant) => grant.clientId === clientId && grant.status === "active");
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
 * End the bot's runner grant now. `unknown`: no such person or workspace; `none`: nothing live to end. `grantIds` are
 * the rows ended, for the route to hand a switched person's object.
 */
export async function endBotRunGrantHandler(
  ctx: MutationCtx,
  args: { workspaceId: string; owner: string; bot: string },
  options: { behind?: boolean } = {},
): Promise<RunEnd> {
  const workspaceId = await runWorkspace(ctx, args.workspaceId);
  if (workspaceId === null) return { status: "unknown", grantIds: [] };
  const userId = await resolveAddressedUser(ctx, { kind: "name", value: args.owner });
  if (userId === null) return { status: "unknown", grantIds: [] };
  if (options.behind === true) await requireSwitched(ctx, userId);
  const clientId = botRunnerClientId(args.bot);
  const now = Date.now();
  const grants = await ctx.db
    .query("oauthGrants")
    .withIndex("by_workspace_user", (q) => q.eq("workspaceId", workspaceId).eq("userId", userId))
    .collect();
  const grantIds: Id<"oauthGrants">[] = [];
  for (const grant of grants) {
    if (grant.clientId !== clientId || grant.status !== "active") continue;
    if ((grant.accessTokenExpiresAt ?? 0) <= now) continue;
    await forgetGrantResolveCache(ctx, { hashedAccessToken: grant.hashedAccessToken });
    await ctx.db.patch(grant._id, { accessTokenExpiresAt: now });
    grantIds.push(grant._id);
  }
  return { status: grantIds.length > 0 ? "ended" : "none", grantIds };
}
