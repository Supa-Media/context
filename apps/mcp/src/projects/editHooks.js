// Kept out of the note writer: planning can call the tool dispatcher,
// which itself imports that writer.
import { afterProjectEdit } from "../../../../packages/projects/save.js";
import { stampProjectIdAfterSave } from "./projectIds.js";
import { stampPositionNumberAfterSave } from "../organization/positionNumbering.js";
import { closePlanningAfterAppSave, closePlanningAfterTool } from "./planningClose.js";

export function appSaved(store, session, { path, committed, previous, access, mode, callTool, isOn }) {
  afterProjectEdit({ mode, changed: committed.text !== previous }, {
    stampId: () => stampProjectIdAfterSave(store, path, committed, previous, access, isOn),
    stampOtherFields: () => stampPositionNumberAfterSave(store, path, committed, previous, { workspaceSlug: session.workspaceSlug }),
    closePlanning: () => closePlanningAfterAppSave(store, session, path, committed.text, callTool, { isOn }),
  });
}

export function toolSaved(store, session, call, callTool) {
  return closePlanningAfterTool(store, session, call, callTool);
}
