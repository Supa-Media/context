import { checkProjectSave, prepareProjectSave } from "../../../../packages/projects/save.js";
import { projectsApp } from "../../../../packages/projects/manifest.js";
import { workspaceNotes } from "../apps/workspaceNotes.js";
import { notesAs } from "../apps/callerNotes.js";
import { recordLifecycleActivity } from "../../../../packages/projects/lifecycleActivity.js";
import { inboxRules } from "../../../../packages/projects/rules/inbox.js";
import { projectOfLifecycle } from "../../../../packages/projects/object/lifecycleAsks.js";
import { assigneeOf, isFinished } from "../../../../packages/projects/rules/ownedProjects.js";
import { unreachedNames } from "./assigneeInbox.js";
import { keepLifecycleComments, lifecycleEvidenceProblem, newProjectFields, newProjectLines } from "./lifecycleOnCreate.js";
import { projectIdForWrite } from "./projectIds.js";
import { DEFAULT_PROJECT_ROOTS, PROJECT_ID_KEY, isProjectId, projectPlace } from "./projectPaths.js";
import { seatStepProblem } from "../../../../packages/projects/rules/seatSteps.js";

const inbox = inboxRules({
  roots: DEFAULT_PROJECT_ROOTS, idKey: PROJECT_ID_KEY, isProjectId, projectPlace, assigneeOf, isFinished, projectOfLifecycle,
});

// Only trusted gateway code sees the writer and authorizes follow-up writes.
// The app gets capabilities bound to the original note and principal.
export function checkSave(store, { path, previous, content, sheet, options }) {
  return checkProjectSave({ path, previous, content, sheet }, {
    migrate: next => keepLifecycleComments(previous, next),
    evidence: next => lifecycleEvidenceProblem(path, previous, next),
    // Only the `seat_check` action decides a seat's step, and it says so in `options`.
    seatStep: next => options.seatCheck === true ? null : seatStepProblem(path, previous, next),
    inbox: next => inbox.problem({ path, previous, next, sheet }, names => unreachedNames(store, names)),
  });
}

// With Projects off a note keeps the ID it has, and none gets a new one. The
// owner and the lifecycle follow from a new ID, so they stop with it.
export async function prepareSave(store, { path, previous, content, as, mailbox, access, isOn }) {
  const { timed } = workspaceNotes(store, projectsApp);
  const prepared = await prepareProjectSave(content, {
    assignId: text => timed("write_project_id", () => projectIdForWrite(store, path, text, previous, isOn)),
    fillOwner: (asked, numbered) => timed("write_project_fields", () =>
      newProjectFields(store, path, { before: previous, asked, content: numbered, as, mailbox })),
  });
  if (!prepared.startLifecycle) return { content: prepared.content };
  return {
    content: prepared.content,
    afterCommit: ({ tier, sealed, content }) => timed("write_lifecycle", () =>
      newProjectLines(store, path, { ...access, tier, sealed, content })),
  };
}

export async function sheetSaved([store, scope, rules, overrides], _save, saved) {
  // The append is an ordinary guarded save. Only lifecycle.csv can emit it,
  // so the activity sheet's own save cannot fan out again.
  if (!saved.path.endsWith("/lifecycle.csv")) return;
  try {
    await recordLifecycleActivity(notesAs({ store, scope, rules, overrides }), saved);
  } catch {
    console.log(JSON.stringify({ event: "lifecycle_activity_append_failed" }));
    return false;
  }
}
