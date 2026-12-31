/**
 * Whether a session may change a note it may see, for the app's save routes and live typing (`live/noteWriteRoute.js`,
 * `live/collaborationRoute.js`, `live/presenceRoute.js`, `live/relayAuthorization.js`). The object asks the same of a
 * trash (`workspaceStore/treeWrites.js`).
 *
 * A note held to the people named on its row is changed by those named to edit, whatever their role in the workspace:
 * an editor named to view may only view it, and a member named to edit may edit it. Everywhere else the role's own
 * write scope decides. An owner's private reading is above the rows.
 */

import { hasScope, SCOPE_WRITE } from "../session.js";
import { CONSOLE_CLIENT_ID } from "../workspaceStore/personRows.js";
import { effectiveVisibility } from "./engine.js";
import { namedForChange, ROW_TOKEN_PATTERN } from "./rowAccess.js";

/** Whether anything here names this session to edit: with neither that nor the write scope, no save is read at all. */
export const namedToEdit = (session) => [...(session.grantedGroups ?? [])].some((name) => name.endsWith("!edit"));

export function mayEditNote(session, path, rules, overrides) {
  const writes = hasScope(session, SCOPE_WRITE);
  if (session.scope === "private") return writes;
  const visibility = effectiveVisibility(path, rules, overrides);
  if (!ROW_TOKEN_PATTERN.test(visibility)) return writes;
  // The person at the app: an AI connection without the write scope was never given leave to write at all.
  return namedForChange(visibility, session.scope, session.grantedGroups) && (writes || session.actorClientId === CONSOLE_CLIENT_ID);
}

/** A save by somebody who may only view the note: said to them, never handed to the control plane. */
export const VIEW_ONLY = Object.freeze({ error: "forbidden", code: "VIEW_ONLY", message: "You can view this note, but you can't change it. Ask its owner for edit access." });
