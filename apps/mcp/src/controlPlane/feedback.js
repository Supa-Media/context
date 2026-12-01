/**
 * Problem reports an agent files with `report_problem`.
 */

/** How long filing a review may take; it runs after the answer has gone, so nobody waits on it. */
export const TEX_REVIEW_FILE_TIMEOUT_MS = 25_000;

const ANSWER_STATUSES = new Set(["queued", "closed", "not_found", "already_answered", "not_texting", "invalid"]);

export function createFeedbackMethods({ post }) {
  return {
    /**
     * File a report as the person this token belongs to.
     *
     * The token is forwarded verbatim, as every call on this client does; the
     * control plane resolves the person from it and runs the same intake as
     * the app's bug button, so this can report on nobody's behalf but the
     * grant's own. Answers `{ eventId }` when it was sent, `{ refused }` with
     * a word (`invalid`, `rate_limited`, `not_configured`, `unavailable`) for
     * a person it resolved, and `null` for a token that resolves to nothing.
     * `texts` — the person's recent texts with Tex — goes only after their
     * YES to the report (`tools/reportGate.js`).
     */
    /**
     * Staff queue the team's reply to one report (`lib/feedback/answers.ts`): `{ status }` with a known code, or
     * null for a caller who is not staff. The reporter is the report's own account; nothing here names them.
     */
    async answerReport(accessToken, reference, message) {
      const parsed = await post("/gateway/feedback", { mode: "answer", accessToken, reference, message });
      const status = parsed?.answer?.status;
      return typeof status === "string" && ANSWER_STATUSES.has(status) ? { status } : null;
    },

    /** Staff close one report without a text (`answer_report` with text false): `{ status }`, or null. */
    async closeReport(accessToken, reference) {
      const parsed = await post("/gateway/feedback", { mode: "close", accessToken, reference });
      const status = parsed?.answer?.status;
      return typeof status === "string" && ANSWER_STATUSES.has(status) ? { status } : null;
    },

    /** The check-in's own person's waiting replies, `[{ reference, message }]`, or null for any other caller. */
    async reportAnswers(accessToken, workspaceId) {
      const parsed = await post("/gateway/feedback", { mode: "answers", accessToken, expectedWorkspaceId: workspaceId });
      if (!Array.isArray(parsed?.answers)) return null;
      return parsed.answers.filter((a) => typeof a?.reference === "string" && typeof a?.message === "string").map((a) => ({ reference: a.reference, message: a.message }));
    },

    /** The check-in appended these replies: how many reports were stamped answered, or null. */
    async reportAnswered(accessToken, workspaceId, references) {
      const parsed = await post("/gateway/feedback", { mode: "answered", accessToken, expectedWorkspaceId: workspaceId, references });
      return typeof parsed?.stamped === "number" ? parsed.stamped : null;
    },

    async reportProblem(accessToken, message, texts = undefined) {
      const parsed = await post("/gateway/feedback", { accessToken, message, ...(typeof texts === "string" ? { texts } : {}) });
      if (parsed?.report && typeof parsed.report.eventId === "string") return { eventId: parsed.report.eventId };
      if (typeof parsed?.refused === "string") return { refused: parsed.refused };
      return null;
    },

    /**
     * Tex's review of a finished conversation (`agent/selfReview.js`), as the
     * texting grant this token belongs to. `{ mode: "tier" }` asks whether it
     * may carry words: `"full"` or `"scores"`, null when the control plane
     * answered anything else. Otherwise it files the scores, and the words when
     * the control plane decides again that they may go: `"full"`, `"scores"`,
     * or null when nothing was filed.
     */
    async texReviewTier(accessToken) {
      const parsed = await post("/gateway/tex-review", { accessToken, mode: "tier" });
      return parsed?.tier === "full" || parsed?.tier === "scores" ? parsed.tier : null;
    },

    /**
     * The facts a review in Tex's Worker decides on, from this grant's own conversation (`texReviews.conversationFacts`):
     * `{ kind, sender: { userId, team, new }, people: [{ userId, team }], spend, filing }`, or null.
     */
    async texReviewFacts(accessToken, texts) {
      const parsed = await post("/gateway/tex-review", { accessToken, mode: "facts", ...(Number.isInteger(texts) ? { texts } : {}) });
      return parsed?.facts !== null && typeof parsed?.facts === "object" ? parsed.facts : null;
    },

    /** One note Tex's Worker rendered, filed into the pinned context's review folder: `{ filed, refused? }`. */
    async fileTexReviewNote(accessToken, note) {
      const parsed = await post("/gateway/tex-review", { accessToken, mode: "note", ...note }, { timeoutMs: TEX_REVIEW_FILE_TIMEOUT_MS });
      return { filed: parsed?.filed === true, ...(typeof parsed?.refused === "string" ? { refused: parsed.refused } : {}) };
    },

    async fileTexReview(accessToken, review) {
      // Filing writes the day's scores note and the review note, each a note save: longer than a lookup.
      const parsed = await post("/gateway/tex-review", { accessToken, ...review }, { timeoutMs: TEX_REVIEW_FILE_TIMEOUT_MS });
      const filed = parsed?.review?.filed;
      return filed === "full" || filed === "scores" ? filed : null;
    },
  };
}
