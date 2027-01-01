/**
 * A dream now, asked for by the person's own agent.
 *
 * Decided by the owner (Dev2), 2026-10-17: in Tex's onboarding, once Tex has
 * read a new person's recent email it runs their first dream straight away
 * and writes a first `tex/about.md`, then confirms it with them, instead of
 * waiting for 3 am.
 *
 * Asking does not run anything here. Context decides who may ask and how
 * often; then it tells Tex (`{ signal: "dream" }` on Tex's `/jobs/signal`),
 * whose own job schedule makes the person's dream due now and hands it out
 * exactly like a nightly one: the same grant from `texJobGrant.ts`, the
 * dreams client's own short grant, the same `dream.run` audit, the same note.
 * So everything a nightly dream may and may not touch holds unchanged.
 *
 * Who may ask, and how often:
 *
 *  - the owner of the personal workspace, through a live grant that clears
 *    `gatewayOwnerClearance` there (owner, write, private) — never for a shared
 *    workspace, and never the dreams client itself, so a dream cannot start
 *    the next one;
 *  - only someone Tex dreams for at all: a linked phone that is not paused;
 *  - only when the built-in model would run it now: the Jev gate a dream's
 *    turn passes (Premium, the switches, the daily cap), asked without
 *    counting, since the dream counts itself when it runs;
 *  - never while one is due or running (Tex's schedule answers that), and at
 *    most once per `DREAM_NOW_WINDOW_MS` of asking (`texCheckInState.dreamAskedAt`).
 *
 * Every started ask is audited as `dream.requested` with the acting client.
 */

import type { Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { recordAudit } from "./audit";
import { gatewayOwnerClearance, resolveGrantByAccessTokenHandler } from "./controlPlane/session";
import { phoneSignInPaused } from "./emailProof";
import { gate } from "./jev/meter";
import { personalWorkspaceOf } from "../textLinks";
import { DREAMS_CLIENT_ID } from "./texJobClients";
import { checkInStateOf, patchCheckInState, zoneOf } from "./texCheckIn";

/** How long after one ask the next is refused. One a morning is plenty; a night's dream still runs. */
export const DREAM_NOW_WINDOW_MS = 6 * 60 * 60 * 1000;

/** The meter's feature a dream's turn is gated and counted on (`functions/builtinModel.ts`). */
const DREAM_FEATURE = "assistant" as const;

/**
 * What the agent is told, as a code. `started`: it will run within a minute or
 * two. `running`: one is due or under way. `recent`: asked within the window,
 * try again at `retryAt`. `not_included`, `daily_limit`, `unavailable` (the
 * built-in model is switched off, or Tex did not answer): the gate's answer.
 * `not_texting`: no linked phone, or texting paused.
 */
export type DreamNowAnswer =
  | { status: "started" }
  | { status: "running" }
  | { status: "recent"; retryAt: number }
  | { status: "not_included" }
  | { status: "daily_limit" }
  | { status: "unavailable" }
  | { status: "not_texting" };

/** May ask: who, for Tex's signal, and who asked, for the audit once Tex started it. */
export type DreamNowAllowed = {
  status: "allowed";
  userId: Id<"users">;
  workspaceId: Id<"workspaces">;
  clientId: string;
  timeZone: string;
};

const GATE_ANSWERS = {
  not_premium: "not_included",
  daily_cap: "daily_limit",
  disabled: "unavailable",
  switched_off: "unavailable",
} as const;

/**
 * May they ask for a dream now? `null` for every caller who may not ask at all
 * (an unknown or dead token, not the owner, not their personal workspace, the
 * dreams client): one answer, so nothing about the workspace is learned from
 * which. Changes nothing.
 */
export async function requestDreamNowHandler(
  ctx: MutationCtx,
  args: { hashedAccessToken: string; expectedWorkspaceId: string },
): Promise<DreamNowAnswer | DreamNowAllowed | null> {
  const session = await resolveGrantByAccessTokenHandler(ctx, { hashedAccessToken: args.hashedAccessToken, places: [args.expectedWorkspaceId] });
  if (session === null || session.clientId === DREAMS_CLIENT_ID) return null;
  const workspaceId = gatewayOwnerClearance(session, args.expectedWorkspaceId);
  if (workspaceId === null) return null;
  const userId = session.actorUserId as Id<"users">;
  if ((await personalWorkspaceOf(ctx, userId)) !== workspaceId) return null;

  const link = await ctx.db
    .query("phoneLinks")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  if (link === null || (await phoneSignInPaused(ctx, userId))) return { status: "not_texting" };

  const now = Date.now();
  const verdict = await gate(ctx, DREAM_FEATURE, workspaceId, now);
  if (!verdict.allowed) return { status: GATE_ANSWERS[verdict.reason] };

  const askedAt = (await checkInStateOf(ctx, userId))?.dreamAskedAt;
  if (askedAt !== undefined && askedAt + DREAM_NOW_WINDOW_MS > now) {
    return { status: "recent", retryAt: askedAt + DREAM_NOW_WINDOW_MS };
  }
  return { status: "allowed", userId, workspaceId, clientId: session.clientId, timeZone: await zoneOf(ctx, userId) };
}

/** Tex started it: the window starts now, and the ask is audited as `dream.requested`. */
export async function recordDreamAskedHandler(
  ctx: MutationCtx,
  args: { userId: Id<"users">; workspaceId: Id<"workspaces">; clientId: string },
): Promise<null> {
  const now = Date.now();
  await patchCheckInState(ctx, args.userId, { dreamAskedAt: now }, now);
  await recordAudit(ctx, {
    workspaceId: args.workspaceId,
    actorUserId: args.userId,
    actorClientId: args.clientId,
    action: "dream.requested",
    details: {},
  });
  return null;
}
