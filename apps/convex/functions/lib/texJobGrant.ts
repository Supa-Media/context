/**
 * One grant for one of Tex's own scheduled jobs, asked for by the texting
 * Worker when the job is due by Tex's own schedule.
 *
 * Tex keeps when each job is due and how the last one went; Context keeps only
 * what this answers: whether the person may still be acted for (phone linked,
 * not paused, still the owner of their personal workspace), a short-lived grant
 * for the job's own first-party client, the audit row, and the phones that are
 * theirs. The grant is never the texting grant, which the next text replaces.
 */

import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { recordAudit } from "./audit";
import { SCOPE_PRIVATE, SCOPE_READ, SCOPE_WRITE, clampScopes, hasOperationScope } from "./consentScopes";
import { applyTexJobGrant, endTexJobGrant, ensureTexJobClient, texJobWorkspace, type MintedToken } from "./texJobs";
import { personalWorkspaceOf } from "../textLinks";
import { accountTimeZone } from "./routines/access";
import { effectiveTimeZone } from "./routines/model";
import { DREAMS_CLIENT_ID, DREAMS_CLIENT_NAME, DREAM_GRANT_TTL_MS } from "./texJobClients";
import { HEARTBEAT_CLIENT_ID, HEARTBEAT_CLIENT_NAME, HEARTBEAT_GRANT_TTL_MS } from "./texJobClients";
import { HOUSEKEEPING_CLIENT_ID, HOUSEKEEPING_CLIENT_NAME, HOUSEKEEPING_GRANT_TTL_MS } from "./texJobClients";
import { checkInStateOf, patchCheckInState } from "./texCheckIn";
import { liveNotices } from "./mailHealth/model";

/** Each job: its own client, its grant's life, and the audit action it writes. */
export const TEX_JOBS = {
  dream: { clientId: DREAMS_CLIENT_ID, clientName: DREAMS_CLIENT_NAME, ttlMs: DREAM_GRANT_TTL_MS, action: "dream.run" },
  heartbeat: { clientId: HEARTBEAT_CLIENT_ID, clientName: HEARTBEAT_CLIENT_NAME, ttlMs: HEARTBEAT_GRANT_TTL_MS, action: "heartbeat.run" },
  housekeeping: {
    clientId: HOUSEKEEPING_CLIENT_ID,
    clientName: HOUSEKEEPING_CLIENT_NAME,
    ttlMs: HOUSEKEEPING_GRANT_TTL_MS,
    action: "housekeeping.run",
  },
} as const;

export type TexJob = keyof typeof TEX_JOBS;

export function isTexJob(value: unknown): value is TexJob {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(TEX_JOBS, value);
}

const JOB_SCOPES = [SCOPE_READ, SCOPE_WRITE, SCOPE_PRIVATE];

/** The most people one page of `linkedPeople` lists. */
export const MAX_LINKED_PAGE = 200;

export type GrantedJob = { grantId: Id<"oauthGrants">; workspaceId: Id<"workspaces">; timeZone: string; phones: string[] };

async function ownPhones(ctx: MutationCtx, userId: Id<"users">): Promise<string[]> {
  const links = await ctx.db
    .query("phoneLinks")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(10);
  return [...new Set(links.map((link) => link.phone))];
}

/**
 * A grant for `job`, or null for every reason the person may not be acted for now (one answer for all of them).
 * `kind: "attention"` is a check-in grant that delivers waiting pings rather than looking: audited as such, and it
 * raises no mailbox notices.
 */
export async function grantTexJobHandler(
  ctx: MutationCtx,
  args: { userId: Id<"users">; job: TexJob; token: MintedToken; kind?: "attention" },
): Promise<GrantedJob | null> {
  const user = await ctx.db.get(args.userId);
  if (user === null) return null;
  const personal = await personalWorkspaceOf(ctx, args.userId);
  if (personal === null) return null;
  const workspaceId = await texJobWorkspace(ctx, args.userId, personal);
  if (workspaceId === null) return null;
  const scopes = clampScopes(JOB_SCOPES, "owner");
  if (!hasOperationScope(scopes)) return null;
  const spec = TEX_JOBS[args.job];
  const now = Date.now();
  await ensureTexJobClient(ctx, spec.clientId, spec.clientName);
  const grantId = await applyTexJobGrant(ctx, {
    clientId: spec.clientId,
    userId: args.userId,
    workspaceId,
    scopes,
    token: args.token,
    expiresAt: now + spec.ttlMs,
    now,
  });
  const attention = args.job === "heartbeat" && args.kind === "attention";
  // A look about to run: what it raises about their mailboxes is kept until its end says it texted (`lib/mailHealth/`).
  if (args.job === "heartbeat") {
    await patchCheckInState(ctx, args.userId, attention ? {} : { lookGrantedAt: now, mailRaising: undefined }, now);
  }
  await recordAudit(ctx, {
    workspaceId,
    actorUserId: args.userId,
    actorClientId: spec.clientId,
    action: attention ? "attention.run" : spec.action,
    details: {},
  });
  return {
    grantId,
    workspaceId,
    timeZone: effectiveTimeZone(undefined, await accountTimeZone(ctx, args.userId)),
    phones: await ownPhones(ctx, args.userId),
  };
}

/**
 * End a job's grant once it has reported: the run `hashedAccessToken` names, or every live one without it. `texted`: a
 * check-in's text reached them, so what it raised about their mailboxes counts as told. `kind: "attention"`: the run
 * was no look and raised nothing, so the notices, which may be a look's beside it, are left alone. Unknown people and
 * workspaces change nothing.
 */
export async function endTexJobHandler(
  ctx: MutationCtx,
  args: { userId: Id<"users">; job: TexJob; hashedAccessToken?: string; texted?: boolean; kind?: "attention" },
): Promise<{ status: "ended" | "unknown"; grantIds: Id<"oauthGrants">[] }> {
  if ((await ctx.db.get(args.userId)) === null) return { status: "unknown", grantIds: [] };
  const workspaceId = await personalWorkspaceOf(ctx, args.userId);
  if (workspaceId === null) return { status: "unknown", grantIds: [] };
  const now = Date.now();
  const grantIds = await endTexJobGrant(ctx, {
    clientId: TEX_JOBS[args.job].clientId,
    userId: args.userId,
    workspaceId,
    ...(args.hashedAccessToken === undefined ? {} : { hashedAccessToken: args.hashedAccessToken }),
    now,
  });
  if (args.job === "heartbeat" && args.kind !== "attention") await settleMailNotices(ctx, args.userId, args.texted === true, now);
  return { status: "ended", grantIds };
}

/** A check-in ended: what its look raised becomes a notice only if it texted them; either way nothing is raising now. */
async function settleMailNotices(ctx: MutationCtx, userId: Id<"users">, texted: boolean, now: number): Promise<void> {
  const row = await checkInStateOf(ctx, userId);
  if (row === null || (row.lookGrantedAt === undefined && row.mailRaising === undefined)) return;
  const raised = row.mailRaising ?? [];
  await ctx.db.patch(row._id, {
    lookGrantedAt: undefined,
    mailRaising: undefined,
    ...(texted && raised.length > 0 ? { mailNotices: [...liveNotices(row.mailNotices, now), ...raised.map((notice) => ({ ...notice, at: now }))] } : {}),
    updatedAt: now,
  });
}
