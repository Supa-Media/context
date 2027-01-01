/**
 * `POST /gateway/tex-review`: Tex's review of a finished conversation
 * (`functions/texReviews.ts`, Tex's code).
 *
 * The two proofs every gateway route spends: the gateway secret (checked by
 * `gatewayRoute`) and the texting grant's own access token, forwarded
 * verbatim and resolved here, so a review is only ever about the conversation
 * that token belongs to.
 *
 * Since the Tex/Context split (2026-11-30) Tex's Worker decides the review and keeps its rows; this route answers
 * only facts and files the notes it rendered:
 *
 *   - `mode: "facts"` `{ texts? }` → `{ facts }` (`texReviews.conversationFacts`), or `{ review: null }`.
 *   - `mode: "note"` → `{ filed }` (`fileNote`).
 *
 * Anything else, the old `tier` and filing calls included, is `{ review: null }`: nothing is decided or kept here.
 */

import { ConvexError } from "convex/values";
import { internal } from "../../../_generated/api";
import type { ActionCtx } from "../../../_generated/server";
import { areasFolder, fileTeamNote } from "../../bugNotes";
import { hashToken } from "../crypto";
import { parseScores, parseTexts, reviewFolder, reviewNotePath, scoresNotePath } from "../feedback/texReviewNote";
import { json, stringField } from "../gatewayAuth";
import type { Id } from "../../../_generated/dataModel";

export async function gatewayTexReviewHandler(ctx: ActionCtx, body: Record<string, unknown>): Promise<Response> {
  const accessToken = stringField(body, "accessToken");
  if (accessToken === null) return json({ review: null });
  const session = await ctx.runQuery(internal.functions.controlPlane.resolveGrantByAccessToken, {
    hashedAccessToken: await hashToken(accessToken),
    places: [],
  });
  if (session === null) return json({ review: null });
  // The facts Tex's Worker decides a review on, and the notes it files (the Tex/Context split, 2026-11-30).
  if (body.mode === "facts") {
    const texts = parseTexts(body.texts);
    const facts = await ctx.runQuery(internal.functions.texReviews.conversationFacts, { grantId: session.grantId, now: Date.now(), ...(texts !== null ? { texts } : {}) });
    return json({ facts });
  }
  if (body.mode === "note") return await fileNote(ctx, session.grantId, body);
  // The tier and the scores row are decided and kept in Tex's Worker now: the old `tier` and filing calls file nothing.
  return json({ review: null });
}

/** A note Tex's Worker rendered is at most this long: a whole review's transcript and its words. */
export const MAX_NOTE_CHARS = 140_000;
/** Where a full review's people go: Context puts in their handles as a JSON list (`["@a","@b"]`), so none ever leaves Context but into the note. */
export const PEOPLE_MARK = "{{people}}";
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const NOTE_ID = /^[a-f0-9]{6,32}$/;

/**
 * `mode: "note"`: one note Tex's Worker rendered, filed in the pinned context's review folder as the control plane
 * always filed it. `note: "scores"` `{ day, body }` replaces the day's scores note; `note: "review"`
 * `{ now, scores, id, body }` adds one review, its people's handles put in for `PEOPLE_MARK` here. The path is
 * Context's, from the folder; nothing in the body picks it. `{ filed: true | false }`, or `{ filed: false, refused }`.
 */
async function fileNote(ctx: ActionCtx, grantId: Id<"oauthGrants">, body: Record<string, unknown>): Promise<Response> {
  const text = typeof body.body === "string" && body.body.length > 0 && body.body.length <= MAX_NOTE_CHARS ? body.body : null;
  const note = body.note === "scores" || body.note === "review" ? body.note : null;
  if (text === null || note === null) return json({ filed: false, refused: "invalid" });
  const filing = await ctx.runQuery(internal.functions.texReviews.reviewFiling, { grantId });
  if (filing === null) return json({ filed: false });
  const log = note === "scores" ? "tex_scores_note" : "tex_review_note";
  const areas = await areasFolder(ctx, filing.destination.workspaceId, log);
  if (areas === undefined) return json({ filed: false });
  const folder = reviewFolder(areas);
  let path: string;
  let rendered = text;
  if (note === "scores") {
    if (typeof body.day !== "string" || !DAY.test(body.day)) return json({ filed: false, refused: "invalid" });
    path = scoresNotePath(folder, body.day);
  } else {
    const scores = parseScores(body.scores);
    const now = typeof body.now === "number" && Number.isFinite(body.now) ? body.now : null;
    const id = typeof body.id === "string" && NOTE_ID.test(body.id) ? body.id : null;
    if (scores === null || now === null || id === null) return json({ filed: false, refused: "invalid" });
    path = reviewNotePath(folder, { now, scores, id });
    rendered = text.split(PEOPLE_MARK).join(JSON.stringify(filing.people.map((handle: string) => `@${handle}`)));
  }
  try {
    await ctx.runMutation(internal.functions.texReviews.claimReviewNote, { userId: filing.userId, note });
  } catch (error) {
    const code = error instanceof ConvexError ? (error.data as { code?: string })?.code : undefined;
    return json({ filed: false, refused: code === "RATE_LIMITED" ? "rate_limited" : "unavailable" });
  }
  const filed = await fileTeamNote(ctx, filing.destination, path, rendered, log, note === "scores" ? { replace: true } : {});
  return json({ filed });
}
