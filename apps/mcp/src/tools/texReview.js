/**
 * `tex_review`: TEX'S SELF-REVIEW ASKS CONTEXT HERE, FROM TEX'S OWN WORKER (docs/decisions/texting-assistant/tex-service.md,
 * docs/decisions/texting-assistant/self-review.md).
 *
 * A finished texted conversation is scored in Tex's Worker (`Supa-Media/tex:tex/gateway/agent/selfReviewHere.js`), where the
 * chat object saw it go quiet. What the review needs of Context beyond the history and its mark's write (`tex_ledger`,
 * `tex_chat_home`, `tex_state`, `tex_model`) is asked here, through the Tex service's door (`callTexAction`, reached
 * only over the `TexMcp` binding with the conversation's own grant, never by a model):
 *
 *   - `op: "start"` `{ key }` → `{ on, mark }`: whether this deployment reviews conversations at all (its
 *     `TEX_REVIEW`, the switch the gateway's `/agent/review` read), and the conversation's last-reviewed fingerprint,
 *     read from the session's own store: one call for the two facts a review starts on. `key` is `texts` on the
 *     person's own texting grant, and `group-<64 hex>` on a group chat's: each grant names only its own conversation.
 *   - `op: "tier"` → `{ tier }`: what the review may carry (`full`, `scores`, or null), the control plane's call on the
 *     session's own token (`controlPlane.texReviewTier`).
 *   - `op: "file"` `{ review }` → `{ filed }`: the review filed on the session's own token (`controlPlane.fileTexReview`),
 *     its known fields only; the control plane checks the tier again and drops words it should not have been sent. A
 *     filing that never answered is a refusal, so Tex's side tells it from one that answered "nothing filed".
 *   - `op: "facts"` `{ texts? }` → `{ facts }`: what a review decided in Tex's Worker needs (the Tex/Context split,
 *     2026-11-30, Architect's limits): the conversation's people by id, each with whether they are on the team, whether
 *     the sender's account is new, the conversation's spend, and whether there is anywhere to file. No handle, phone or
 *     workspace; Tex keeps the sharing yeses and decides the tier.
 *   - `op: "note"` `{ note }` → `{ filed }`: one note Tex rendered, filed into the pinned context's review folder at a
 *     path Context picks; a full review's `{{people}}` is filled with the conversation's handles there, so none leaves
 *     Context.
 *
 * Who the review is about is the session's own token, never anything in the arguments: no argument names a token, a
 * workspace or a person. Only Tex's texting grants reach it. Without the door's control plane (Tex in-process in the
 * gateway, which asks its own) it refuses.
 */

import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../machines/reach.js";
import { toolError } from "./results.js";

export const TEX_REVIEW_TOOL = "tex_review";

/** Where a conversation's mark is kept (`selfReview.js` `REVIEW_MARK_PREFIX`, `tex_state`'s `REVIEW_MARK`). */
const MARK_PREFIX = ".context/agent/reviews/";
/** Each grant's own conversation: the person's texts, or one group chat's, by its memory's hash. */
const KEY_OF = Object.freeze({ [TEXTS_CLIENT_ID]: /^texts$/, [TEXTS_GROUP_CLIENT_ID]: /^group-[a-f0-9]{64}$/ });
/** The fields a review is filed with (`selfReview.js` `reviewOutcome`), and no others. */
const REVIEW_FIELDS = ["reason", "scores", "task", "signals", "texts", "words"];
const ARGUMENTS = Object.freeze({ start: new Set(["op", "key"]), tier: new Set(["op"]), file: new Set(["op", "review"]), facts: new Set(["op", "texts"]), note: new Set(["op", "note"]) });
/** The fields a note is filed with (`gatewayRoutes/texReview.ts` `fileNote`), and no others. */
const NOTE_FIELDS = ["note", "day", "now", "scores", "id", "body"];

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** The mark a kept record holds, or null, as `selfReview.js` `readMark` reads it. */
function markIn(text) {
  try {
    const mark = JSON.parse(text)?.mark;
    return typeof mark === "string" ? mark : null;
  } catch {
    return null;
  }
}

/**
 * One `tex_review` call for `session` on its own store. `door` is what the Tex service's door hands an action
 * (`texMcpDoor.js`): this deployment's env and control plane.
 */
export async function texReviewAction(args, store, session, { env = null, controlPlane = null } = {}) {
  if (env === null || controlPlane === null || typeof controlPlane.texReviewTier !== "function" || typeof controlPlane.fileTexReview !== "function") return toolError("No review door here. Call it over the TexMcp binding instead.");
  const keyShape = Object.hasOwn(KEY_OF, session?.actorClientId) ? KEY_OF[session.actorClientId] : null;
  if (keyShape === null) return toolError("Only Tex's own texting grants review a conversation. Use one of those grants, then try again.");
  if (typeof session.accessToken !== "string" || session.accessToken === "") return toolError("No grant to review on. Pass a texting grant, then try again.");
  const a = isObject(args) ? args : {};
  if (!Object.hasOwn(ARGUMENTS, a.op)) return toolError("Pass op start, tier, file, facts or note.");
  const extra = Object.keys(a).find((name) => !ARGUMENTS[a.op].has(name));
  if (extra !== undefined) return toolError(`${TEX_REVIEW_TOOL} ${a.op} takes no ${extra}: leave it out, then try again.`);
  if (a.op === "start") {
    if (typeof a.key !== "string" || !keyShape.test(a.key)) return toolError("Pass this grant's own conversation as key.");
    const on = env.TEX_REVIEW === "on";
    if (!on) return ok({ on: false, mark: null });
    const object = await store.get(`${MARK_PREFIX}${a.key}.json`);
    return ok({ on: true, mark: object ? markIn(await object.text()) : null });
  }
  if (a.op === "tier") {
    const tier = await controlPlane.texReviewTier(session.accessToken).catch(() => null);
    return ok({ tier: tier === "full" || tier === "scores" ? tier : null });
  }
  if (a.op === "facts") {
    if (typeof controlPlane.texReviewFacts !== "function") return toolError("No review door here. Call it over the TexMcp binding instead.");
    const texts = Number.isInteger(a.texts) && a.texts > 0 ? a.texts : undefined;
    const facts = await controlPlane.texReviewFacts(session.accessToken, texts).catch(() => undefined);
    if (facts === undefined) return toolError("The facts did not answer. Try again at the next review.");
    return ok({ facts });
  }
  if (a.op === "note") {
    if (typeof controlPlane.fileTexReviewNote !== "function") return toolError("No review door here. Call it over the TexMcp binding instead.");
    if (!isObject(a.note)) return toolError("Pass the note as one object.");
    const note = {};
    for (const field of NOTE_FIELDS) if (a.note[field] !== undefined) note[field] = a.note[field];
    try {
      return ok(await controlPlane.fileTexReviewNote(session.accessToken, note));
    } catch {
      return toolError("The filing did not answer and may still land. Try again at the next review.");
    }
  }
  if (!isObject(a.review)) return toolError("Pass the review as one object.");
  const review = {};
  for (const field of REVIEW_FIELDS) if (a.review[field] !== undefined) review[field] = a.review[field];
  let filed;
  try {
    filed = await controlPlane.fileTexReview(session.accessToken, review);
  } catch {
    // Never answered: it may still land, so Tex's side keeps the turns marked (`reviewOutcome`).
    return toolError("The filing did not answer and may still land. Keep the turns marked, then try again at the next review.");
  }
  return ok({ filed: filed === "full" || filed === "scores" ? filed : null });
}
