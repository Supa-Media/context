/**
 * The workspace object's one answer to "may this member edit this path?" (`rowNames.js` `mayEdit`), shared by the
 * gateway's member write door (`ws.access.edit`), the note flush re-check (`collabReplace.js`) and the member sheet
 * put (`memberFilePut.js`).
 *
 * Three outcomes, because "no" and "cannot tell yet" are different answers (code-guide F4):
 *  - `{edit: true}`: a live workspace member holds an edit grant on the row governing the path now;
 *  - `{edit: false}`: judged, and the member holds no edit grant;
 *  - `{edit: false, unavailable: true}`: this object cannot judge yet (a narrowing mark is open, no access set is
 *    held, or the rules held were not rendered from it). A save must retry rather than answer a terminal refusal.
 */

import { ACCESS_HOMES } from "./access.js";
import { HOMES } from "./api.js";

export const MEMBER_EDIT_REFUSED = Object.freeze({
  code: "INSUFFICIENT_ROLE",
  message: 'This action requires the "editor" role or higher.',
});

export const MEMBER_EDIT_UNAVAILABLE = Object.freeze({
  code: "MEMBER_EDIT_UNAVAILABLE",
  message: "the workspace object could not judge this save yet",
});

/** Whether a live workspace member may edit `path` here, or whether this object cannot tell yet. */
export function memberEditVerdict(store, userId, path) {
  if (typeof userId !== "string" || userId === "" || userId.length > 64) return { edit: false };
  if (typeof path !== "string" || path === "") return { edit: false };
  const members = store?.members;
  if (!members || typeof members.member !== "function") return { edit: false };
  const member = members.member(userId);
  if (member === null || member === undefined || member.role !== "member") return { edit: false };
  if (members.home?.() !== ACCESS_HOMES.OBJECT || store.rows?.home?.() !== HOMES.OBJECT) return { edit: false };
  // A narrowing the control plane took and this object has not pushed yet: it cannot judge by older rows.
  if (store.marks?.behind?.() === true) return { edit: false, unavailable: true };
  const rowGrants = members.rowGrants;
  if (rowGrants === null || rowGrants === undefined) return { edit: false };
  if (typeof rowGrants.editVerdict === "function") return rowGrants.editVerdict(member, path);
  if (typeof rowGrants.mayEdit === "function") return { edit: rowGrants.mayEdit(member, path) === true };
  return { edit: false };
}
