/**
 * `POST /gateway/flags` `{ accessToken, set?: { flag, to, why, read, override } }`: a staff member's own AI connection
 * reads the feature flags, or sets one where they allowed that connection to (`lib/flagConnections.ts`). The gateway
 * secret is checked by `gatewayRoute`; the person and the connection come from the token, never from the body.
 *
 * Always 200: `{ answer }`, null for anybody who may not ask.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, stringField } from "../gatewayAuth";

const text = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");

export async function gatewayFlagsHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  if (accessToken === null) return json({ answer: null });
  const hashedAccessToken = await hashToken(accessToken);
  const asked = body.set !== null && typeof body.set === "object" ? (body.set as Record<string, unknown>) : null;
  if (body.set !== undefined && asked === null) return json({ answer: null });
  const set =
    asked === null
      ? {}
      : { set: { flagId: text(asked.flag, 100), to: text(asked.to, 20), why: text(asked.why, 1000), read: text(asked.read, 500), override: text(asked.override, 400) } };
  return json({ answer: await ctx.runMutation(internal.functions.featureFlags.flagsFromConnection, { hashedAccessToken, ...set }) });
}
