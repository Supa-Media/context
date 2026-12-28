/**
 * Tex onboarding metrics, from Tex's Worker, behind its own secret (`AGENT_WORKER_SECRET`; `functions/texOnboarding.ts`,
 * `docs/decisions/data-and-metrics/onboarding-funnel.md`):
 *
 *  - `POST /agent-texts/onboarding` `{ phone, events }` → `{ status: "ok", kept }` | `{ status: "gone", kept: 0 }`:
 *    a texter's setup steps and the facts only Tex knows, as codes from `lib/texOnboarding.ts` (at most 10 a call;
 *    anything else is dropped, never a word they wrote).
 *  - `POST /agent-texts/lab-onboarding` `{ accessToken, days? }` → `{ status: "ok", funnel }` | `{ status: "refused" }`:
 *    the Lab's onboarding map, as counts, for a developer. Nothing about any one person (Billy's privacy call is
 *    still open, 2026-12-01).
 *
 * Always 200 with a status, `bad_request` for a body without what it needs. Nothing is logged.
 *
 * And from the gateway, behind its secret (`TEX_ONBOARDING_GATEWAY_ROUTES`):
 *
 *  - `POST /gateway/tex-onboarding-state` `{ accessToken, expectedWorkspaceId }` → `{ state: { rung, has, aiApp } | null }`:
 *    the person's own life rung and catalog marks, and whether an AI app of theirs is connected (null: couldn't tell), for their own Tex (`tex_connectors` `onboarding_state`). Only the
 *    owner of that personal workspace, off the token's grant; null for anyone else.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { hashToken } from "../crypto";
import { json, stringField } from "../gatewayAuth";

export async function agentTextsOnboardingHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const phone = stringField(body, "phone");
  if (phone === null || !Array.isArray(body.events) || body.events.length === 0 || body.events.length > 10) return json({ status: "bad_request" });
  return json(await ctx.runMutation(internal.functions.texOnboarding.recordForPhone, { phone, events: body.events }));
}

export async function labOnboardingHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  if (accessToken === null) return json({ status: "bad_request" });
  const hashedAccessToken = await hashToken(accessToken);
  if (!(await ctx.runQuery(internal.functions.labWho.isDeveloper, { hashedAccessToken }))) return json({ status: "refused" });
  const days = typeof body.days === "number" && Number.isFinite(body.days) ? body.days : undefined;
  const funnel = await ctx.runQuery(internal.functions.texOnboarding.funnel, days === undefined ? {} : { days });
  return json({ status: "ok", funnel });
}

export async function gatewayOnboardingStateHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  const expected = stringField(body, "expectedWorkspaceId");
  if (accessToken === null || expected === null) return json({ state: null });
  const state = await ctx.runQuery(internal.functions.texOnboarding.stateForOwner, { hashedAccessToken: await hashToken(accessToken), expectedWorkspaceId: expected });
  return json({ state });
}

/** Registered in `http.ts` behind the gateway's secret. */
export const TEX_ONBOARDING_GATEWAY_ROUTES = [["/gateway/tex-onboarding-state", gatewayOnboardingStateHandler]] as const;

/** Registered together in `http.ts`, each behind the agent Worker's secret. */
export const TEX_ONBOARDING_ROUTES = [
  ["/agent-texts/onboarding", agentTextsOnboardingHandler],
  ["/agent-texts/lab-onboarding", labOnboardingHandler],
] as const;
