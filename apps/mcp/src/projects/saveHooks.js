import { positionNumberForWrite } from "../organization/positionNumbering.js";
import { checkProjectSave, prepareProjectSave } from "../../../../packages/projects/save.js";
import { phase } from "../mcp/phase.js";
import { recordLifecycleActivity } from "../workspaceStore/lifecycleActivity.js";
import { noInboxProblem } from "./assigneeInbox.js";
import { decisionRowsProblem } from "../asks/decisionSheet.js";
import { keepLifecycleComments } from "./lifecycleMigration.js";
import { lifecycleEvidenceProblem, newProjectFields, newProjectLines } from "./lifecycleOnCreate.js";
import { projectIdForWrite } from "./projectIds.js";
import { seatStepProblem } from "./seatSteps.js";

/** What an ordinary save may not write in the sheets one action keeps, or null. The action itself says so in `options`. */
const ownRowsProblem = (path, previous, next, { seatCheck, askLead }) =>
  (seatCheck === true ? null : seatStepProblem(path, previous, next)) ?? (askLead === true ? null : decisionRowsProblem(path, previous, next));

// Only trusted gateway code sees the writer and authorizes follow-up writes.
// The app gets capabilities bound to the original note and principal.
export function checkSave(store, { path, previous, content, sheet, options }) {
  return checkProjectSave({ path, previous, content, sheet }, {
    migrate: next => keepLifecycleComments(previous, next),
    evidence: next => lifecycleEvidenceProblem(path, previous, next),
    decisions: next => ownRowsProblem(path, previous, next, options),
    inbox: next => noInboxProblem(store, path, previous, next, { sheet }),
  });
}

// With Projects off a note keeps the ID it has, and none gets a new one. The
// owner and the lifecycle follow from a new ID, so they stop with it.
export async function prepareSave(store, { path, previous, content, as, mailbox, access, isOn }) {
  const prepared = await prepareProjectSave(content, {
    assignId: text => phase(store, "write_project_id", () => projectIdForWrite(store, path, text, previous, isOn)),
    stampOtherFields: text => phase(store, "write_position_number", () => positionNumberForWrite(store, path, text, previous)),
    fillOwner: (asked, numbered) => phase(store, "write_project_fields", () =>
      newProjectFields(store, path, { before: previous, asked, content: numbered, as, mailbox })),
  });
  if (!prepared.startLifecycle) return { content: prepared.content };
  return {
    content: prepared.content,
    afterCommit: ({ tier, sealed, content }) => phase(store, "write_lifecycle", () =>
      newProjectLines(store, path, { ...access, tier, sealed, content })),
  };
}

export async function sheetSaved(access, save, saved) {
  // The append is an ordinary guarded save. Only lifecycle.csv can emit it,
  // so the activity sheet's own save cannot fan out again.
  if (!saved.path.endsWith("/lifecycle.csv")) return;
  await recordLifecycleActivity(access, save, saved).catch(() =>
    console.log(JSON.stringify({ event: "lifecycle_activity_append_failed" })));
}
