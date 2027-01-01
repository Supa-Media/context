/**
 * `POST /gateway/feedback`: a problem report an agent files through the
 * gateway's `report_problem` tool.
 *
 * The two proofs every gateway route spends: the gateway secret (checked by
 * `gatewayRoute` before this runs) and the person's own access token,
 * forwarded verbatim and resolved here. The person the report is filed as is
 * the grant's, never anything the gateway names, and the report goes through
 * the same intake as the app's bug button (`lib/feedback/deliver.ts`): the
 * same ten-a-day budget per person, the same Sentry envelope, nothing of the
 * report stored.
 *
 * One exception, by where it goes: a report from the texting grant (or Tex in
 * a group chat, filed as its tagger, never with texts) is a bug
 * report the person filed with Tex, and it lands as a note in the pinned
 * context's `tex-bugs/` folder instead of Sentry (`bugNotes.ts`). Only on a
 * deployment that has a pinned context; a self-hosted one sends it to Sentry.
 *
 * Always 200. `{ report: { eventId } }` when it was sent. `{ report: null }`
 * for a token that resolves to nothing, one answer for every reason. And
 * `{ report: null, refused }` for a person the token did resolve to, with a
 * word the gateway turns into a sentence: `invalid`, `rate_limited`,
 * `not_configured` or `unavailable`.
 */

import { ConvexError } from "convex/values";
import { internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { fileBugNote } from "../../bugNotes";
import { TEXTS_CLIENT_ID, parseAgentReport } from "../feedback/agentReport";
import { deliverFeedback } from "../feedback/deliver";
import { feedbackRoute } from "../feedback/route";
import { json, stringField } from "../gatewayAuth";
import { TEXTS_GROUP_CLIENT_ID } from "../../textGroups";
import type { FeedbackChannel } from "../feedback/deliver";

const REFUSALS: Record<string, string> = {
  FEEDBACK_INVALID: "invalid",
  FEEDBACK_RATE_LIMITED: "rate_limited",
  FEEDBACK_BUSY: "unavailable",
  FEEDBACK_UNAVAILABLE: "unavailable",
};

/** Whether a client's reports are Tex's bug notes: a text, or Tex in a group chat as its tagger (Tex Devs, 2026-10-26). */
export function filedAsBugNote(clientId: string): boolean {
  return clientId === TEXTS_CLIENT_ID || clientId === TEXTS_GROUP_CLIENT_ID;
}

/**
 * The same route answers a report (`lib/feedback/answers.ts`), by `mode`:
 * `answer` (staff queue a reply: `{ reference, message }` → `{ answer }`),
 * `answers` (the check-in collects its person's: `{ expectedWorkspaceId }` →
 * `{ answers }`) and `answered` (it says which it appended: `{ expectedWorkspaceId,
 * references }` → `{ stamped }`). Each is null for a caller who may not.
 */
async function answerModeHandler(ctx: ActionCtx, mode: string, accessToken: string, body: Record<string, unknown>): Promise<Response> {
  const hashedAccessToken = await hashToken(accessToken);
  if (mode === "close") {
    const reference = stringField(body, "reference");
    if (reference === null) return json({ answer: { status: "invalid" } });
    return json({ answer: await ctx.runMutation(internal.functions.feedback.closeReport, { hashedAccessToken, reference }) });
  }
  if (mode === "answer") {
    const reference = stringField(body, "reference");
    const message = typeof body.message === "string" ? body.message : null;
    if (reference === null || message === null) return json({ answer: { status: "invalid" } });
    return json({ answer: await ctx.runMutation(internal.functions.feedback.queueReportAnswer, { hashedAccessToken, reference, message }) });
  }
  const expectedWorkspaceId = stringField(body, "expectedWorkspaceId");
  if (expectedWorkspaceId === null) return json(mode === "answers" ? { answers: null } : { stamped: null });
  if (mode === "answers") {
    return json({ answers: await ctx.runMutation(internal.functions.feedback.pendingReportAnswers, { hashedAccessToken, expectedWorkspaceId }) });
  }
  const references = Array.isArray(body.references) ? body.references.filter((r): r is string => typeof r === "string").slice(0, 20) : [];
  return json({ stamped: await ctx.runMutation(internal.functions.feedback.ackReportAnswers, { hashedAccessToken, expectedWorkspaceId, references }) });
}

const ANSWER_MODES = new Set(["answer", "close", "answers", "answered"]);

export async function gatewayFeedbackHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const mode = typeof body.mode === "string" ? body.mode : null;
  if (mode !== null && ANSWER_MODES.has(mode)) {
    if (accessToken === null) return json(mode === "answer" || mode === "close" ? { answer: null } : mode === "answers" ? { answers: null } : { stamped: null });
    return await answerModeHandler(ctx, mode, accessToken, body);
  }
  if (accessToken === null) return json({ report: null });

  const session = await ctx.runQuery(internal.functions.controlPlane.resolveGrantByAccessToken, {
    hashedAccessToken: await hashToken(accessToken),
    places: [],
  });
  if (session === null) return json({ report: null });

  const userId = session.actorUserId as Id<"users">;
  const bugNote = filedAsBugNote(session.clientId) ? await ctx.runQuery(internal.functions.bugNotes.destination, { userId }) : null;
  const route = bugNote === null ? await feedbackRoute(ctx, userId) : null;
  if (route === null && bugNote === null) return json({ report: null, refused: "not_configured" });

  try {
    const report = parseAgentReport({
      message: body.message,
      clientName: session.clientName ?? "",
      clientId: session.clientId,
      texts: body.texts,
    });
    // Which way it came in, for the bug reports sheet: Tex by text, Tex in a group chat, or another AI.
    const channel: FeedbackChannel = session.clientId === TEXTS_CLIENT_ID ? "tex" : session.clientId === TEXTS_GROUP_CLIENT_ID ? "tex-group" : "agent";
    const sent =
      bugNote !== null
        ? await deliverFeedback(ctx, {
            userId,
            report,
            channel,
            send: (eventId, now) => fileBugNote(ctx, bugNote, { message: report.message, texts: report.texts, eventId, now }),
          })
        : await deliverFeedback(ctx, { ...route!(report), userId, report, channel });
    return json({ report: sent });
  } catch (error) {
    const code = error instanceof ConvexError ? (error.data as { code?: string })?.code : undefined;
    // Anything unexpected is "unavailable" rather than a 500: the gateway can
    // only report a 500 as the control plane being down.
    return json({ report: null, refused: (code && REFUSALS[code]) || "unavailable" });
  }
}
