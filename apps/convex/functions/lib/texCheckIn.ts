/**
 * Context's side of Tex's check-in, now that Tex keeps the check-in's schedule
 * itself (Tex's own job schedule; the repository split of 2026-11-30).
 *
 * Context keeps what is Context's: who may ask for the person's attention and
 * how many a day (`lib/attention/ask.ts`), which mailbox states a look has told
 * them (`lib/mailHealth/`), the look's grant (`lib/texJobGrant.ts`) and the
 * audit. Tex keeps when each look and ping is due. Context tells Tex two
 * things over `POST /jobs/signal` on Tex's Worker, behind the Worker's own
 * secret (`AGENT_WORKER_SECRET`) at `TEX_AGENT_ORIGIN`, the same door the
 * sign-in codes use (`texLineCodes.ts`):
 *
 *  - `{ signal: "mail", userId, timeZone }`: new mail landed in their personal
 *    workspace, so Tex may bring the next look forward.
 *  - `{ signal: "attention", userId, urgency, timeZone }`: a ping was accepted.
 *    Tex answers `{ dueAt }`.
 *  - `{ signal: "dream", userId, timeZone }`: their agent may have a dream now
 *    (`lib/dreamNow.ts`). Tex answers `{ status: "started" | "running" }`.
 *  - `{ signal: "invite", userId, timeZone, invitationId }`: they were just invited to a
 *    workspace (`lib/invitations/invite.ts`, behind `tex.invite-confirm`), so
 *    Tex may ask them once whether they want to join. Tex reads the
 *    invitation itself, through `join_workspace` under their own grant. `invitationId` is one random
 *    opaque id made for the signal (not the row id, nothing from the workspace, inviter or time), so a
 *    retry reuses it and a second invitation has its own (Billy t_6p4u, 2026-12-16).
 *  - `{ signal: "mailArrived", userId, timeZone, mail }`: one new message in
 *    their own mailbox (`lib/texMailArrived.ts`, behind `tex.mail-arrived`),
 *    as typed facts: ids, times and yes/no (`texContract/mailArrived.cjs`).
 *  - `{ signal: "forget", userId }`: their account is being deleted
 *    (`lib/account/personalRows.ts`), so every chat of Tex's deletes what it
 *    saved to start their next reply on. Tex answers 503 while one hasn't.
 *
 * Only ids, a zone, codes and those typed facts cross: never a mail's body,
 * subject or address, a ping's words or a phone.
 */

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { internal } from "../../_generated/api";
import { texAgentOrigin } from "./texLineCodes";
import { accountTimeZone } from "./routines/access";
import { effectiveTimeZone } from "./routines/model";
import type { AttentionUrgency } from "./attention/model";
import type { MailArrived } from "@context/shared/src/texContract/mailArrived.cjs";

export const TEX_JOB_SIGNAL_PATH = "/jobs/signal";
/** A signal Tex did not take is tried again this many times, a minute apart. */
export const MAX_SIGNAL_TRIES = 3;
export const SIGNAL_RETRY_MS = 60 * 1000;
const SIGNAL_TIMEOUT_MS = 8_000;

export type TexSignal =
  | { signal: "gmailConnected"; userId: string; at: number }
  | { signal: "mail"; userId: string; timeZone: string }
  | { signal: "attention"; userId: string; urgency: AttentionUrgency; timeZone: string }
  | { signal: "dream"; userId: string; timeZone: string }
  | { signal: "forget"; userId: string }
  | { signal: "invite"; userId: string; timeZone: string; invitationId?: string }
  | { signal: "mailArrived"; userId: string; timeZone: string; mail: MailArrived };

type Environment = Record<string, string | undefined>;

/**
 * Send one signal to Tex's Worker. Answers its JSON, or null when this
 * deployment has no Tex Worker or the Worker did not take it.
 */
export async function postTexSignal(
  signal: TexSignal,
  { env = process.env, fetcher = fetch }: { env?: Environment; fetcher?: typeof fetch } = {},
): Promise<Record<string, unknown> | null> {
  // Only test-phone Tex uses staging Context. Regular staging Tex uses production Context.
  const configured = texAgentOrigin(env);
  const origin = signal.signal === "gmailConnected" && env.APP_ENV === "staging"
    ? configured?.replace(/^https:\/\/context-agent-staging(?=\.[a-z0-9-]+\.workers\.dev$)/, "https://context-agent-fresh") ?? null
    : configured;
  const secret = env.AGENT_WORKER_SECRET?.trim();
  if (origin === null || !secret) return null;
  try {
    const response = await fetcher(`${origin}${TEX_JOB_SIGNAL_PATH}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify(signal),
      redirect: "manual",
      signal: AbortSignal.timeout(SIGNAL_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = (await response.json().catch(() => null)) as unknown;
    return body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Send a signal after this mutation commits (a mutation cannot fetch); retried a few times if Tex does not take it. */
export async function signalTex(ctx: MutationCtx, signal: TexSignal): Promise<void> {
  await ctx.scheduler.runAfter(0, internal.functions.texCheckIns.sendSignal, { signal, attempt: 1 });
}

export async function zoneOf(ctx: QueryCtx, userId: Id<"users">): Promise<string> {
  return effectiveTimeZone(undefined, await accountTimeZone(ctx, userId));
}

/** What a look for mail did, for the caller to say (`gatewayRoutes/gmailPush.ts`). */
export type MailLookStatus = "no_checkin" | "signalled";

/**
 * A Gmail pass or push wrote mail into this workspace: tell Tex, if it is
 * someone's personal workspace and they text Tex. Tex decides whether the next
 * look comes forward (its spacing, the day's texts, the night).
 */
export async function tellTexOfMail(ctx: MutationCtx, args: { workspaceId: Id<"workspaces"> }): Promise<MailLookStatus> {
  const workspace = await ctx.db.get(args.workspaceId);
  if (workspace === null || workspace.kind !== "personal") return "no_checkin";
  const userId = workspace.createdBy;
  const link = await ctx.db
    .query("phoneLinks")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  if (link === null) return "no_checkin";
  await signalTex(ctx, { signal: "mail", userId, timeZone: await zoneOf(ctx, userId) });
  return "signalled";
}

export async function checkInStateOf(ctx: QueryCtx, userId: Id<"users">): Promise<Doc<"texCheckInState"> | null> {
  return await ctx.db
    .query("texCheckInState")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
}

type StatePatch = Partial<Omit<Doc<"texCheckInState">, "_id" | "_creationTime" | "userId">>;

/** Change the person's row, making it the first time. */
export async function patchCheckInState(ctx: MutationCtx, userId: Id<"users">, patch: StatePatch, now: number): Promise<void> {
  const row = await checkInStateOf(ctx, userId);
  if (row === null) {
    await ctx.db.insert("texCheckInState", { userId, ...patch, updatedAt: now });
    return;
  }
  await ctx.db.patch(row._id, { ...patch, updatedAt: now });
}
