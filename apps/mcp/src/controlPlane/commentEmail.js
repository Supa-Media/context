/**
 * The comment email digest, handed to the control plane to send (`POST /gateway/comments/email`). The workspace object
 * composed it for one account (`workspaceStore/commentEmailRun.js`); the control plane finds that account's verified
 * address, checks it is still a member of the workspace, and sends through Resend. It keeps none of the words.
 */

const COMMENT_EMAIL_TIMEOUT_MS = 20_000;

export function createCommentEmailMethods({ post }) {
  return {
    /**
     * Resolves `{ok, timeZone?, reason?}`: `timeZone` is the account's own, for the quiet hours. Throws when unreachable.
     * `idempotencyKey` goes on to Resend, so a retry of an email whose answer was lost is not sent twice.
     */
    async commentEmail(workspaceId, { userId, subject, text, unsubscribe, idempotencyKey }) {
      return await post("/gateway/comments/email", { workspaceId, userId, subject, text, unsubscribe, idempotencyKey }, { timeoutMs: COMMENT_EMAIL_TIMEOUT_MS });
    },
  };
}
