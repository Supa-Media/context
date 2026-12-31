// What Context itself does around every save, whichever apps are here: a position keeps its number, and only ask_lead
// writes its answers. It runs after the apps' stages, on the text they leave, and no app or switch can turn it off.
import { decisionRowsProblem } from "../asks/decisionSheet.js";
import { phase } from "../mcp/phase.js";
import { positionNumberForWrite, stampPositionNumberAfterSave } from "../organization/positionNumbering.js";

function checkSave(_store, { path, previous, content, sheet, options }) {
  const refusal = sheet && options?.askLead !== true ? decisionRowsProblem(path, previous, content) : null;
  return refusal ? { refusal } : { content };
}

async function prepareSave(store, { path, previous, content }) {
  return { content: await phase(store, "write_position_number", () => positionNumberForWrite(store, path, content, previous)) };
}

// Only a whole save can drop a number. A cell edit and a collaborative edit never stamp the note.
function appSaved(store, session, { path, committed, previous, mode }) {
  if (mode === "whole") stampPositionNumberAfterSave(store, path, committed, previous, { workspaceSlug: session.workspaceSlug });
}

export const hostStages = Object.freeze({ checkSave, prepareSave, appSaved });
