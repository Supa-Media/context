/**
 * Answering a bug report: the team's reply reaches the person who filed it,
 * by Tex on their own line, and the report is stamped answered then
 * (Billy, 2026-12-01: "Tex may text the reporter on their own line ... It
 * only answers a report that person filed. It only uses the number on the
 * account that filed it. A person approves each message before it sends";
 * Architect, 2026-12-01, option B).
 *
 * Three steps, each its own proof:
 *
 *  1. `queueReportAnswer`: staff, through the gateway's held `answer_report`
 *     (a person's yes first), name a report by its reference and give the
 *     reply. The person is the receipt's own account, never anything the call
 *     names. The reply is kept on the receipt (`answerText`) and nowhere
 *     else, and their check-in is made due for attention.
 *  2. `pendingReportAnswers`: their check-in, on its own grant for their own
 *     personal workspace, reads what waits for them, and appends each to
 *     `tex/attention/` as a waiting ping keyed by the reference, where the
 *     delivery that texts every agent's ping finds it.
 *  3. `ackReportAnswers`: the check-in says which it appended; each reply's
 *     text is dropped and the report stamped answered, once.
 *
 * A reply nobody collected in `ANSWER_TTL_MS` is dropped unsent, and the
 * report stays unanswered. The reply is never logged, audited, put in an
 * error or mailed: audit rows carry the reference only.
 */

import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx } from "../../../_generated/server";
import { recordAudit } from "../audit";
import { userIsStaff } from "../admin";
import { gatewayOwnerClearance, resolveGrantByAccessTokenHandler } from "../controlPlane/session";
import { phoneSignInPaused } from "../emailProof";
import { accountTimeZone } from "../routines/access";
import { effectiveTimeZone } from "../routines/model";
import { personalWorkspaceOf } from "../../textLinks";
import { HEARTBEAT_CLIENT_ID, armHeartbeat } from "../heartbeats/model";
import { pingDueAt } from "../attention/model";

/** The longest reply: one text, read in one go. Checked again where the check-in appends it. */
export const MAX_ANSWER_CHARS = 600;
/** A reply waits this long for the person's check-in, then is dropped unsent. */
export const ANSWER_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** A report's reference: the event id the person was told. */
export const REFERENCE = /^[0-9a-f]{32}$/;
/** The most replies one check-in collects. */
const MAX_PENDING = 20;

export type QueueAnswer =
  | { status: "queued" }
  | { status: "not_found" | "already_answered" | "not_texting" | "invalid" };

/** One line, trimmed, or null when it is empty or too long. */
export function answerTextOf(message: unknown): string | null {
  if (typeof message !== "string") return null;
  const flat = message.replace(/\s+/g, " ").trim();
  if (flat === "" || flat.length > MAX_ANSWER_CHARS) return null;
  return flat;
}

async function receiptOf(ctx: MutationCtx, reference: string): Promise<Doc<"feedbackReceipts"> | null> {
  return await ctx.db
    .query("feedbackReceipts")
    .withIndex("by_eventId", (q) => q.eq("eventId", reference))
    .first();
}

/**
 * Staff queue one reply to one report. `null` for a caller who is not staff,
 * one answer for every reason. A report about content, one still sending, one
 * already answered, or one with a reply already waiting is refused by code.
 */
export async function queueReportAnswerHandler(
  ctx: MutationCtx,
  args: { hashedAccessToken: string; reference: string; message: string; now?: number },
): Promise<QueueAnswer | null> {
  const session = await resolveGrantByAccessTokenHandler(ctx, { hashedAccessToken: args.hashedAccessToken });
  if (session === null || session.clientId === HEARTBEAT_CLIENT_ID) return null;
  const staff = session.actorUserId as Id<"users">;
  if (!(await userIsStaff(ctx, staff))) return null;
  const text = answerTextOf(args.message);
  if (text === null || !REFERENCE.test(args.reference)) return { status: "invalid" };

  const receipt = await receiptOf(ctx, args.reference);
  if (receipt === null || receipt.state !== "sent" || receipt.channel === undefined || receipt.channel === "content") {
    return { status: "not_found" };
  }
  // One answer per report: the first reply is the one the 2-day metric measures.
  if (receipt.answeredAt !== undefined || receipt.answerText !== undefined) return { status: "already_answered" };

  const reporter = receipt.userId;
  const workspaceId = await personalWorkspaceOf(ctx, reporter);
  const link = await ctx.db
    .query("phoneLinks")
    .withIndex("by_user", (q) => q.eq("userId", reporter))
    .first();
  if (workspaceId === null || link === null || (await phoneSignInPaused(ctx, reporter))) return { status: "not_texting" };

  const now = args.now ?? Date.now();
  await ctx.db.patch(receipt._id, { answerText: text, answerQueuedAt: now });

  // Their check-in delivers it with any other ping, as an agent's ask would be: due now, or after their night.
  const timeZone = effectiveTimeZone(undefined, await accountTimeZone(ctx, reporter));
  const byUser = () =>
    ctx.db
      .query("texHeartbeats")
      .withIndex("by_user", (q) => q.eq("userId", reporter))
      .first();
  if ((await byUser()) === null) await armHeartbeat(ctx, { userId: reporter, workspaceId, timeZone, now });
  const row = await byUser();
  if (row !== null) {
    const dueAt = pingDueAt("asked", now, timeZone, row.attentionTextedAt);
    const waiting = typeof row.attentionDueAt === "number" ? row.attentionDueAt : null;
    await ctx.db.patch(row._id, { attentionDueAt: waiting === null ? dueAt : Math.min(waiting, dueAt), attentionTries: 0, updatedAt: now });
  }
  await recordAudit(ctx, {
    workspaceId,
    actorUserId: staff,
    actorClientId: session.clientId,
    action: "feedback.answer_queued",
    details: { reference: args.reference },
  });
  return { status: "queued" };
}

export type CloseReport = { status: "closed" } | { status: "not_found" | "already_answered" | "invalid" };

/**
 * Staff close one report without a text: a report from staff or an internal one, which nobody outside needs told
 * (Billy, 2026-12-01). The report is stamped answered now; nothing is queued, texted or kept but the stamp. `null` for
 * a caller who is not staff. A report already answered, or with a reply waiting to be texted, is left as it is.
 */
export async function closeReportHandler(
  ctx: MutationCtx,
  args: { hashedAccessToken: string; reference: string; now?: number },
): Promise<CloseReport | null> {
  const session = await resolveGrantByAccessTokenHandler(ctx, { hashedAccessToken: args.hashedAccessToken });
  if (session === null || session.clientId === HEARTBEAT_CLIENT_ID) return null;
  const staff = session.actorUserId as Id<"users">;
  if (!(await userIsStaff(ctx, staff))) return null;
  if (!REFERENCE.test(args.reference)) return { status: "invalid" };
  const receipt = await receiptOf(ctx, args.reference);
  if (receipt === null || receipt.state !== "sent") return { status: "not_found" };
  if (receipt.answeredAt !== undefined || receipt.answerText !== undefined) return { status: "already_answered" };
  const now = args.now ?? Date.now();
  await ctx.db.patch(receipt._id, { answeredAt: Math.max(now, receipt.createdAt) });
  const workspaceId = await personalWorkspaceOf(ctx, staff);
  if (workspaceId !== null) {
    await recordAudit(ctx, { workspaceId, actorUserId: staff, actorClientId: session.clientId, action: "feedback.closed", details: { reference: args.reference } });
  }
  return { status: "closed" };
}

/** The check-in's own person, or null: its own grant, owner of their own personal workspace. */
async function checkInPerson(ctx: MutationCtx, hashedAccessToken: string, expectedWorkspaceId: string): Promise<Id<"users"> | null> {
  const session = await resolveGrantByAccessTokenHandler(ctx, { hashedAccessToken });
  if (session === null || session.clientId !== HEARTBEAT_CLIENT_ID) return null;
  const workspaceId = gatewayOwnerClearance(session, expectedWorkspaceId);
  if (workspaceId === null) return null;
  const userId = session.actorUserId as Id<"users">;
  if ((await personalWorkspaceOf(ctx, userId)) !== workspaceId) return null;
  return userId;
}

/** The person's own reports with a reply still waiting, newest first. Ones past their time are dropped unsent. */
async function waitingOf(ctx: MutationCtx, userId: Id<"users">, now: number) {
  const receipts = await ctx.db
    .query("feedbackReceipts")
    .withIndex("by_user_created", (q) => q.eq("userId", userId))
    .order("desc")
    .take(400);
  const waiting: Doc<"feedbackReceipts">[] = [];
  for (const receipt of receipts) {
    if (receipt.answerText === undefined) continue;
    if (receipt.answerQueuedAt === undefined || now - receipt.answerQueuedAt > ANSWER_TTL_MS) {
      await ctx.db.patch(receipt._id, { answerText: undefined, answerQueuedAt: undefined });
      continue;
    }
    waiting.push(receipt);
  }
  return waiting.slice(0, MAX_PENDING);
}

/** What waits for the check-in's own person: `[{ reference, message }]`, or null for any other caller. */
export async function pendingReportAnswersHandler(
  ctx: MutationCtx,
  args: { hashedAccessToken: string; expectedWorkspaceId: string; now?: number },
): Promise<{ reference: string; message: string }[] | null> {
  const userId = await checkInPerson(ctx, args.hashedAccessToken, args.expectedWorkspaceId);
  if (userId === null) return null;
  const waiting = await waitingOf(ctx, userId, args.now ?? Date.now());
  return waiting.map((receipt) => ({ reference: receipt.eventId, message: receipt.answerText as string }));
}

/**
 * The check-in appended these: each reply's text goes, and its report is
 * stamped answered once. A reference that is not this person's own waiting
 * reply is ignored. Answers how many were stamped, or null for any other caller.
 */
export async function ackReportAnswersHandler(
  ctx: MutationCtx,
  args: { hashedAccessToken: string; expectedWorkspaceId: string; references: string[]; now?: number },
): Promise<number | null> {
  const userId = await checkInPerson(ctx, args.hashedAccessToken, args.expectedWorkspaceId);
  if (userId === null) return null;
  const now = args.now ?? Date.now();
  const wanted = new Set(args.references.filter((reference) => REFERENCE.test(reference)).slice(0, MAX_PENDING));
  let stamped = 0;
  for (const receipt of await waitingOf(ctx, userId, now)) {
    if (!wanted.has(receipt.eventId)) continue;
    await ctx.db.patch(receipt._id, {
      answerText: undefined,
      answerQueuedAt: undefined,
      ...(receipt.answeredAt === undefined ? { answeredAt: Math.max(now, receipt.createdAt) } : {}),
    });
    stamped += 1;
  }
  return stamped;
}
