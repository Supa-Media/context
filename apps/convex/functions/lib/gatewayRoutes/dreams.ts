/**
 * Tex's dream now over HTTP. Registered in `http.ts`, behind the gateway's
 * secret, with the person's own access token:
 *
 *  - `POST /gateway/dreams/start`: their agent asks for a dream now
 *    (`lib/dreamNow.ts`). Context decides who may ask and how often; Tex's own
 *    job schedule makes the dream due (`lib/texCheckIn.ts`).
 *
 * It carries no note text in either direction.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, stringField } from "../gatewayAuth";
import { postTexSignal } from "../texCheckIn";

/**
 * `POST /gateway/dreams/start` — `{ accessToken, expectedWorkspaceId }` →
 * `{ dream: { status, retryAt? } | null }`. Always 200; `null` is every caller
 * who may not ask, one answer for every reason. The person and the workspace
 * come off the token's live grant, never from anything the gateway names.
 */
export async function gatewayDreamsStartHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  if (accessToken === null || expected === null) return json({ dream: null });
  const asked = await ctx.runMutation(internal.functions.dreams.requestDreamNow, {
    hashedAccessToken: await hashToken(accessToken),
    expectedWorkspaceId: expected,
  });
  if (asked === null || asked.status !== "allowed") return json({ dream: asked });
  const answer = await postTexSignal({ signal: "dream", userId: asked.userId, timeZone: asked.timeZone });
  if (answer?.status === "running") return json({ dream: { status: "running" } });
  // Tex did not answer: nothing was started, so the window does not start either.
  if (answer?.status !== "started") return json({ dream: { status: "unavailable" } });
  await ctx.runMutation(internal.functions.dreams.recordDreamAsked, {
    userId: asked.userId,
    workspaceId: asked.workspaceId,
    clientId: asked.clientId,
  });
  return json({ dream: { status: "started" } });
}
