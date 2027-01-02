/**
 * The access rules, from the gateway's side: what the store that serves them
 * (`store/privacyAuthority.js`) asks of the control plane.
 *
 * Every call spends the person's token, as `/gateway/binding` does (or, for a
 * queued move, its job ticket), and names the workspace only for the control
 * plane to compare with the one that proof reaches. The rules travel as names and visibilities, never as note text.
 */

import { CONTROL_PLANE_WRITE_TIMEOUT_MS } from "./client.js";

export function createPrivacyMethods({ post }) {
  return {
    /**
     * The access rules one request's store serves, and the two questions a change to a row asks. The change itself is the
     * workspace object's (`store/objectAccess.js`).
     *
     * @param {{accessToken: string}|{ticket: string}} proof exactly one of the two
     * @param {string} expectedWorkspaceId
     * @param {object} rules the rules the binding carried, as the control plane renders them for this reader
     * @returns {import("../store/privacyAuthority.js").PrivacyAuthority}
     */
    privacyAuthority(proof, expectedWorkspaceId, rules) {
      const credential =
        typeof proof?.accessToken === "string" ? { accessToken: proof.accessToken } : { ticket: proof?.ticket };
      return {
        rules,
        /**
         * Handles to who holds them (`gatewayHandles.ts`), for the workspace object's cache of names: read only,
         * owner only. `users` are account ids, each answered under itself if they are a member here.
         * `{ok: true, resolved: [{handle, grantee: {kind, id} | null}]}`.
         */
        async resolveHandles(handles, users = []) {
          return await post("/gateway/privacy", { ...credential, expectedWorkspaceId, op: "resolveHandles", handles, ...(users.length > 0 ? { users } : {}) }, { timeoutMs: CONTROL_PLANE_WRITE_TIMEOUT_MS });
        },
        /**
         * Who a move or an archive would newly open something to (`lib/nodes/opening.ts`): read only.
         * `{ok: true, opening: {readers: {chat, names, others, all, leaves} | null, refused?} | null}`.
         */
        async opening({ action, items }) {
          return await post("/gateway/privacy", { ...credential, expectedWorkspaceId, op: "opening", action, items }, { timeoutMs: CONTROL_PLANE_WRITE_TIMEOUT_MS });
        },
      };
    },
  };
}
