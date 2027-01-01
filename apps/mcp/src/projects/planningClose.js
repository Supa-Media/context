/**
 * The planning step that closes itself behind a save (`packages/projects/planningSaves.js`), in the saver's own session.
 * `callTool` is `callToolForSession`; the save it makes is marked `closesPlanning`, so it never sets this off again.
 */
import { savedNote } from "../apps/savedNote.js";
import { sessionNotes } from "../apps/sessionNotes.js";
import { workspaceNotes } from "../apps/workspaceNotes.js";
import { projectsApp } from "../../../../packages/projects/manifest.js";
import { afterAppSave, afterToolSave } from "../../../../packages/projects/planningSaves.js";
import { projectRootsOf } from "./projectIds.js";

const hostOf = (store, session, callTool, isOn) => ({
  env: store?.env,
  notes: () => sessionNotes(store, session, callTool, { closesPlanning: true }),
  roots: () => projectRootsOf(store),
  isOn,
  said: workspaceNotes(store, projectsApp).said,
});

/** After a tool call (`tools/session.js`). */
export async function closePlanningAfterTool(store, session, { options = {}, isOn, ...call }, callTool) {
  const path = options.closesPlanning === true ? null : savedNote(call);
  if (path !== null) await afterToolSave(hostOf(store, session, callTool, isOn), path);
}

/** After the app saves a note (`live/collaborationRoute.js`, `live/noteWriteRoute.js`). */
export const closePlanningAfterAppSave = (store, session, path, text, callTool, { quietMs, isOn } = {}) =>
  afterAppSave(hostOf(store, session, callTool, isOn), path, text, { quietMs });
