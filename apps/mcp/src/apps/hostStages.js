// What Context itself does around every save, whichever apps are here: a position keeps its number, and only ask_lead
// writes its answers, and a CSV file an app declared takes only values its columns hold. It runs after the apps' stages, on the text they leave, and no app or switch can turn it off.
import { decisionRowsProblem } from "../asks/decisionSheet.js";
import { sheetCatalog } from "./sheetCatalog.js";
import { checkDeclaredSheet } from "./sheetCheck.js";
import { phase } from "../mcp/phase.js";
import { positionNumberForWrite, stampPositionNumberAfterSave } from "../organization/positionNumbering.js";

const checkSave = (catalog) => (store, { path, previous, content, sheet, sealed, switchOf, options }) => {
  const refusal = sheet && options?.askLead !== true ? decisionRowsProblem(path, previous, content) : null;
  if (refusal) return { refusal };
  // A locked sheet's rows are not read here, before or after.
  return sheet && sealed !== true ? checkDeclaredSheet(store, { path, previous, content, switchOf }, catalog) : { content };
};

async function prepareSave(store, { path, previous, content }) {
  return { content: await phase(store, "write_position_number", () => positionNumberForWrite(store, path, content, previous)) };
}

// Only a whole save can drop a number. A cell edit and a collaborative edit never stamp the note.
function appSaved(store, session, { path, committed, previous, mode }) {
  if (mode === "whole") stampPositionNumberAfterSave(store, path, committed, previous, { workspaceSlug: session.workspaceSlug });
}

/** Over the sheets apps declared: the bundled ones', or a test's own. */
export const hostStagesOver = (catalog) => Object.freeze({ checkSave: checkSave(catalog), prepareSave, appSaved });
export const hostStages = hostStagesOver(sheetCatalog);
