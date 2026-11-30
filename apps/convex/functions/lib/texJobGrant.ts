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
import { DREAMS_CLIENT_ID, DREAMS_CLIENT_NAME, DREAM_GRANT_TTL_MS } from "./dreams/model";
import { HEARTBEAT_CLIENT_ID, HEARTBEAT_CLIENT_NAME, HEARTBEAT_GRANT_TTL_MS } from "./heartbeats/model";
import { HOUSEKEEPING_CLIENT_ID, HOUSEKEEPING_CLIENT_NAME, HOUSEKEEPING_GRANT_TTL_MS } from "./housekeeping/model";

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

export type GrantedJob = { token: number; workspaceId: Id<"workspaces">; timeZone: string; phones: string[] };

async function ownPhones(ctx: MutationCtx, userId: Id<"users">): Promise<string[]> {
  const links = await ctx.db
    .query("phoneLinks")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(10);
  return [...new Set(links.map((link) => link.phone))];
}

/** A grant for `job`, or null for every reason the person may not be acted for now (one answer for all of them). */
export async function grantTexJobHandler(
  ctx: MutationCtx,
  args: { userId: Id<"users">; job: TexJob; token: MintedToken },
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
  await applyTexJobGrant(ctx, {
    clientId: spec.clientId,
    userId: args.userId,
    workspaceId,
    scopes,
    token: args.token,
    expiresAt: now + spec.ttlMs,
    now,
  });
  await recordAudit(ctx, { workspaceId, actorUserId: args.userId, actorClientId: spec.clientId, action: spec.action, details: {} });
  return {
    token: 0,
    workspaceId,
    timeZone: effectiveTimeZone(undefined, await accountTimeZone(ctx, args.userId)),
    phones: await ownPhones(ctx, args.userId),
  };
}

/** End a job's grant once it has reported. Unknown people and workspaces change nothing. */
export async function endTexJobHandler(ctx: MutationCtx, args: { userId: Id<"users">; job: TexJob }): Promise<"ended" | "unknown"> {
  if ((await ctx.db.get(args.userId)) === null) return "unknown";
  const workspaceId = await personalWorkspaceOf(ctx, args.userId);
  if (workspaceId === null) return "unknown";
  await endTexJobGrant(ctx, { clientId: TEX_JOBS[args.job].clientId, userId: args.userId, workspaceId, now: Date.now() });
  return "ended";
}
