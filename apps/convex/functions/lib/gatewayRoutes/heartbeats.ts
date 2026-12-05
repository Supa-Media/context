/**
 * Attention pings over HTTP. Registered in `http.ts`, behind the gateway's
 * secret, with the person's own access token:
 *
 *  - `POST /gateway/attention/ask`: one of their agents asks for their
 *    attention (`lib/attention/ask.ts`). It carries how urgent, never the
 *    words: those wait in `tex/attention/` in their bucket.
 *
 * It carries no note text in either direction.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { badRequest, json, stringField } from "../gatewayAuth";
import { isAttentionUrgency, pingDueAt } from "../attention/model";
import { SOON_MS } from "../attention/ask";
import { SIGNAL_RETRY_MS, postTexSignal } from "../texCheckIn";

/**
 * `POST /gateway/attention/ask` — `{ accessToken, expectedWorkspaceId, urgency, deliver }` →
 * `{ attention: { status, dueAt?, timeZone? } | null }`. Always 200 for a
 * well-formed ask; `null` is every caller who may not ask, one answer for
 * every reason. The person and the workspace come off the token's live grant.
 */
export async function gatewayAttentionAskHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  const urgency = body.urgency;
  if (!isAttentionUrgency(urgency) || typeof body.deliver !== "boolean") return badRequest();
  if (accessToken === null || expected === null) return json({ attention: null });
  const asked = await ctx.runMutation(internal.functions.heartbeats.requestAttention, {
    hashedAccessToken: await hashToken(accessToken),
    expectedWorkspaceId: expected,
    urgency,
    deliver: body.deliver,
  });
  if (asked === null || asked.status !== "accepted") return json({ attention: asked });
  // Counted: Tex's check-in schedule says when it goes (`lib/texCheckIn.ts`).
  const now = Date.now();
  const signal = { signal: "attention" as const, userId: asked.userId, urgency, timeZone: asked.timeZone };
  const answered = await postTexSignal(signal);
  let dueAt = typeof answered?.dueAt === "number" && Number.isFinite(answered.dueAt) ? answered.dueAt : null;
  if (dueAt === null) {
    // Tex did not take it now: sent again shortly, and the agent told when it would go by the same rules.
    await ctx.scheduler.runAfter(SIGNAL_RETRY_MS, internal.functions.texCheckIns.sendSignal, { signal, attempt: 2 });
    dueAt = pingDueAt(urgency, now, asked.timeZone, undefined);
  }
  return json({ attention: { status: dueAt - now <= SOON_MS ? "soon" : "later", dueAt, timeZone: asked.timeZone } });
}
