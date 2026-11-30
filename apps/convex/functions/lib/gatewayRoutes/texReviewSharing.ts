/**
 * `POST /agent-texts/review-sharing`: the facts a texted yes or no to sharing finished Tex conversations needs, behind
 * the agent Worker's secret like every `/agent-texts/*` route. Tex's Worker keeps the yes itself (the Tex/Context
 * split, 2026-11-30); a call without a mode, which set it here once, is a 400.
 *
 * `{ mode: "facts", phone, participants? }` → `{ status: "unlinked" }`, or `{ status: "ok", userId, team,
 * participants? }`: the facts Tex's Worker sets its own yes on, each person by id and team only.
 */

import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { MAX_GROUP_PARTICIPANTS } from "../../textGroups";
import { badRequest, json, stringField } from "../gatewayAuth";

export async function agentTextsReviewSharingHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const phone = stringField(body, "phone");
  const share = body.share;
  const participants = body.participants;
  if (phone === null || phone.length > 320 || (share !== undefined && typeof share !== "boolean")) return badRequest();
  if (participants !== undefined && (!Array.isArray(participants) || participants.length > MAX_GROUP_PARTICIPANTS * 2 || participants.some((entry) => typeof entry !== "string" || entry.length > 320))) {
    return badRequest();
  }
  // Tex keeps the yeses (the Tex/Context split, 2026-11-30): `mode: "facts"` answers only who the numbers are and
  // whether they are on the team (`texReviews.textsSharingFacts`), and sets nothing.
  if (body.mode === "facts") {
    return json(await ctx.runQuery(internal.functions.texReviews.textsSharingFacts, { phone, ...(participants !== undefined ? { participants: participants as string[] } : {}) }));
  }
  // Tex keeps the yes and sets it itself: a call without a mode set it here once, and now sets nothing.
  return badRequest();
}
