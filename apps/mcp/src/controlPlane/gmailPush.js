/**
 * Gmail push (`src/gmailPush/`): the gateway's calls to Convex for it. Convex
 * mints every Google token and calls Gmail itself; nothing here carries one.
 * Each call takes the gateway secret only, never a person's token.
 *
 * Answers are validated here, so a malformed one is a refusal, not a value a
 * caller has to trust.
 */

const WHY = /^[A-Za-z0-9_]{1,80}$/;
const KEY = /^[0-9a-f]{64}$/;
const MAX_MAILBOXES = 50;

export function createGmailPushMethods({ post }) {
  return {
    /** The Gmail connections whose mailboxes push is watching: `[{ connectionId, mailboxKey }]`, at most 50. No address. */
    async gmailPushMailboxes() {
      const answer = await post("/gateway/gmail-push/mailboxes", {});
      if (!Array.isArray(answer?.mailboxes)) return [];
      return answer.mailboxes
        .filter((entry) => typeof entry?.connectionId === "string" && entry.connectionId.length <= 200
          && typeof entry?.mailboxKey === "string" && KEY.test(entry.mailboxKey))
        .slice(0, MAX_MAILBOXES)
        .map(({ connectionId, mailboxKey }) => ({ connectionId, mailboxKey }));
    },
    /** A push came in for this connection: Convex pulls its mail forward. `{ status }`. */
    async gmailPushLanded(connectionId, address) {
      const answer = await post("/gateway/gmail-push/landed", { connectionId, address });
      return { status: typeof answer?.status === "string" && answer.status.length <= 64 ? answer.status : "unavailable" };
    },
    /** Renew this connection's Gmail watch on `topic`: `{ ok: true, expiresAt }` (ms) or `{ ok: false, why }`. */
    async gmailPushRenew(connectionId, topic) {
      const answer = await post("/gateway/gmail-push/renew", { connectionId, topic });
      if (answer?.ok === true && Number.isFinite(answer.expiresAt)) return { ok: true, expiresAt: answer.expiresAt };
      return { ok: false, why: typeof answer?.why === "string" && WHY.test(answer.why) ? answer.why : "unavailable" };
    },
  };
}
