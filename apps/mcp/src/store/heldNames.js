/**
 * The names a workspace's rows give the person reading: a note or folder they were named on, by account, address or
 * group. The rows live in the workspace's own object and nowhere else, so the session, which the person's object or the
 * control plane made, can't know them: `ws.open` answers them (`workspaceStore/rowNames.js` `held`) and they are laid
 * on the session here, before anything is judged by it.
 *
 * Only on a session that reads as that person (`readsAsPerson`), the ones their names were always given to
 * (`personRows.js` `holdsGrantedNames`). A group chat reads by what all of its people hold, a seat run and Context's
 * own clients by none, and a guest or a Tex guest chat by other rules: a name given to any of them would open the
 * person's own notes to somebody else.
 */

import { readsByOtherRules } from "../live/readerNames.js";
import { ROW_NAME_PATTERN } from "../privacy/rowAccess.js";
import { holdsGrantedNames } from "../workspaceStore/personRows.js";

/** Whether `session` reads as the person it names, with everything shared with them. */
export function readsAsPerson(session) {
  if (typeof session?.actorUserId !== "string" || session.actorUserId === "") return false;
  if (typeof session.actorClientId !== "string" || !holdsGrantedNames(session.actorClientId)) return false;
  if ((session.room ?? null) !== null || session.askerOwn === true || typeof session.texChatId === "string") return false;
  if (session.setupRead === true || session.seatRun !== undefined) return false;
  return !readsByOtherRules(session);
}

/**
 * Lay `names` (`@#<id>`, `@#<id>!edit`) on a session that reads as its person. Its set is its own (`grantedGroupsOf`).
 * With `whole` they are all the person has here, so a row's name the session brought goes: it was copied from the
 * control plane's rows, which don't hear that somebody was taken off a note, or may only view it now. `unsure` are the
 * names the rows can't resolve for this person: one of those stays when the session brought it.
 */
export function takeHeldNames(session, names, whole = false, unsure = []) {
  if (!Array.isArray(names) || !(session?.grantedGroups instanceof Set) || !readsAsPerson(session)) return;
  if (whole) for (const name of session.grantedGroups) if (ROW_NAME_PATTERN.test(name.slice(1)) && !unsure.includes(name)) session.grantedGroups.delete(name);
  for (const name of names) {
    if (typeof name === "string" && name.startsWith("@") && ROW_NAME_PATTERN.test(name.slice(1))) session.grantedGroups.add(name);
  }
}
