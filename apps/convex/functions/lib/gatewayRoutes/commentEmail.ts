/**
 * `POST /gateway/comments/email` — `{ workspaceId, userId, subject?, text?, unsubscribe? }` → `{ ok, timeZone?, reason? }`,
 * behind the gateway's secret only (`gatewayRoute`), like `/gateway/bots/mail`: the caller is a workspace object's
 * comment email digest (`apps/mcp/src/workspaceStore/commentEmailRun.js`), with nobody signed in.
 *
 * With no `subject` it sends nothing and answers the member's own time zone, which the object asks once before a
 * person's first email so the quiet hours are theirs. With one, it sends the email through Resend to the account's
 * verified address (`functions/commentEmail.ts` says why only to a live member, and why nothing is kept), with the
 * one-click unsubscribe headers (RFC 8058) pointing at the footer's signed "turn off" link.
 *
 * The object's `idempotencyKey` goes to Resend as its `Idempotency-Key`: an email whose answer was lost (this request
 * outran the gateway's timeout after Resend took it) is retried under the same key, and Resend answers with the first
 * send. Resend refusing the key because the retry's words differ (`invalid_idempotent_request`) means that key's email
 * already went, so it answers ok and the object marks the items mailed rather than trying again.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { json, stringField } from "../gatewayAuth";
import { sendAccountMailResult } from "../accountMail";
import { sanitizeHeaderText } from "../invitationEmail";

const MAX_SUBJECT = 200;
const MAX_TEXT = 40_000;
const FROM_ENV_VAR = "COMMENT_EMAIL_FROM";
/** The object's key: `comment-email/` and a SHA-256 in hex (`emailKey`). Resend takes up to 256 characters. */
const IDEMPOTENCY_KEY = /^comment-email\/[a-f0-9]{64}$/;

function log(fields: { event: "sent" | "skipped" | "send_failed"; reason?: string; status?: number; workspaceId?: string }): void {
  console.log(JSON.stringify({ controlPlane: "comment-email", ...fields }));
}

/** The footer's "turn off" link, when it is one: https, no whitespace, a sane length. */
function unsubscribeOf(body: Record<string, unknown>): string | null {
  const link = stringField(body, "unsubscribe");
  if (link === null || link.length > 1000 || !/^https:\/\/[^\s<>"]+$/.test(link)) return null;
  return link;
}

export async function gatewayCommentEmailHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const workspaceId = stringField(body, "workspaceId");
  const userId = stringField(body, "userId");
  if (workspaceId === null || userId === null) return json({ ok: false, reason: "invalid" });
  const recipient = await ctx.runQuery(internal.functions.commentEmail.recipient, { workspaceId, userId });
  if (recipient === null) {
    log({ event: "skipped", reason: "not_a_member_or_unverified", workspaceId });
    return json({ ok: false, reason: "no_recipient" });
  }
  const subject = stringField(body, "subject");
  if (subject === null) return json({ ok: true, timeZone: recipient.timeZone });
  const text = stringField(body, "text");
  const unsubscribe = unsubscribeOf(body);
  const idempotencyKey = stringField(body, "idempotencyKey");
  if (text === null || text.length > MAX_TEXT || unsubscribe === null) return json({ ok: false, reason: "invalid" });
  if (idempotencyKey !== null && !IDEMPOTENCY_KEY.test(idempotencyKey)) return json({ ok: false, reason: "invalid" });
  if (!(await ctx.runMutation(internal.functions.commentEmail.claim, { workspaceId, userId }))) {
    log({ event: "skipped", reason: "daily_limit", workspaceId });
    return json({ ok: false, reason: "daily_limit" });
  }
  const result = await sendAccountMailResult("comment_email", {
    to: recipient.email,
    // Its own sender when the deployment names one; otherwise the account mail sender (`accountMail.ts`).
    ...(process.env[FROM_ENV_VAR] ? { from: process.env[FROM_ENV_VAR] } : {}),
    subject: sanitizeHeaderText(subject).slice(0, MAX_SUBJECT),
    text,
    headers: { "List-Unsubscribe": `<${unsubscribe}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    ...(idempotencyKey === null ? {} : { idempotencyKey }),
  });
  if (!result.ok && result.reason === "invalid_idempotent_request") {
    log({ event: "sent", reason: "already_sent", workspaceId });
    return json({ ok: true, timeZone: recipient.timeZone });
  }
  if (!result.ok) {
    log({ event: "send_failed", reason: result.reason, workspaceId, ...(result.status === undefined ? {} : { status: result.status }) });
    return json({ ok: false, reason: "send_failed" });
  }
  log({ event: "sent", workspaceId });
  return json({ ok: true, timeZone: recipient.timeZone });
}
