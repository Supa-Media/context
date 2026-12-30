// Kept out of the note writer: planning can call the tool dispatcher,
// which itself imports that writer.
import { afterProjectEdit } from "../../../../packages/projects/save.js";
import { stampProjectIdAfterSave } from "../projects/projectIds.js";
import { stampPositionNumberAfterSave } from "../projects/positionNumbering.js";
import { closePlanningAfterAppSave, closePlanningAfterTool } from "../projects/planningClose.js";

export function afterAppSave(store, session, { path, committed, previous, access, mode, callTool }) {
  afterProjectEdit({ mode, changed: committed.text !== previous }, {
    stampId: () => stampProjectIdAfterSave(store, path, committed, previous, access),
    stampOtherFields: () => stampPositionNumberAfterSave(store, path, committed, previous, { workspaceSlug: session.workspaceSlug }),
    closePlanning: () => closePlanningAfterAppSave(store, session, path, committed.text, callTool),
  });
}

export function afterToolSave(store, session, call, callTool) {
  if (call.name !== "write_note" || !call.result || call.result.isError) return;
  return closePlanningAfterTool(store, session, call, callTool);
}
