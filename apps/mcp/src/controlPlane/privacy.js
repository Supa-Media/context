/**
 * The access rules, from the gateway's side: what the store that serves them
 * (`store/privacyAuthority.js`) asks of the control plane.
 *
 * Every call spends the person's token, as `/gateway/binding` does (or, for a
 * queued move, its job ticket), and names the workspace only for the control
 * plane to compare with the one that proof reaches. The rules travel as names and visibilities, never as note text.
 */

import { CONTROL_PLANE_WRITE_TIMEOUT_MS, ControlPlaneError } from "./client.js";

export function createPrivacyMethods({ post }) {
  return {
    /**
     * The access rules one request's store serves, and the calls it makes to change a row.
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
         * One row's base, from the version the gateway holds. Answers the control plane's own answer
         * (`{ok, version}` or `{ok: false, code}`) rather than throwing, so the caller can map CONFLICT and FORBIDDEN
         * to its own errors. A base names no `grantees`, so the people the owner named are kept: a list is sent only when the
         * caller gives one (`[]` clears it). Sending `[]` for a tier would wipe them.
         */
        async setAccess(change) {
          const body = { path: change.path, base: change.base };
          if (Array.isArray(change.grantees)) body.grantees = change.grantees;
          if (typeof change.expectedVersion === "number") body.expectedVersion = change.expectedVersion;
          // The fingerprint of the row the caller read: when sent, the row alone is judged (`accessRowFingerprint.cjs`).
          if (typeof change.expectedRow === "string") body.expectedRow = change.expectedRow;
          // The tier the caller read the path at (`store/privacyAuthority.js` `sawTeam`).
          if (change.saw === "team") body.saw = "team";
          // The whole tier asked for, which decides the list too (`accessWrite.js` `tierChange`).
          if (typeof change.tier === "string") body.tier = change.tier;
          // Said only for a folder: a path with no row takes its pending access as the row it is for (`pendingAccess.ts`).
          if (change.kind === "folder") body.kind = "folder";
          return await post("/gateway/privacy", { ...credential, expectedWorkspaceId, op: "setAccess", ...body }, { timeoutMs: CONTROL_PLANE_WRITE_TIMEOUT_MS });
        },
        /**
         * People added to one row's list (`set_visibility`'s `people`), each `{handle|email, role}`.
         * Adds, never replaces; owner only. Answers the control plane's own answer, as `setAccess` does.
         */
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
        async addGrantees(change) {
          return await post("/gateway/privacy", {
            ...credential,
            expectedWorkspaceId,
            op: "addGrantees",
            path: change.path,
            entries: change.entries,
          }, { timeoutMs: CONTROL_PLANE_WRITE_TIMEOUT_MS });
        },
      };
    },
  };
}
