/** A new project's lifecycle (`packages/projects/lifecycleWork.js`), over the notes of one store. */
import { isSealed } from "../apps/workspaceNotes.js";
import { lifecycleWork } from "../../../../packages/projects/lifecycleWork.js";
import { projectWorkspace } from "./workspace.js";

const lifecycles = lifecycleWork(isSealed);

/** What a save's writer, or the owner a pass runs for, may see. Rules are always needed, for the visibility checks. */
const notesOf = (store, { scope = "private", rules = [], overrides } = {}) => projectWorkspace(store, { scope, rules, overrides });

/** Where the lifecycle of the project whose note is `path` goes, or null where it gets none. */
export const lifecyclePathFor = lifecycles.pathFor;

export const writeLifecycleBeside = (store, path, { scope, rules, overrides, ...asked } = {}) =>
  lifecycles.writeBeside(notesOf(store, { scope, rules, overrides }), path, { ...asked, by: scope });

export const fillLifecyclesPage = (store, { rules, overrides, ...asked } = {}) => lifecycles.fillPage(notesOf(store, { rules, overrides }), asked);

export const projectsMissingFields = (store, asked) => lifecycles.missingFields(notesOf(store), asked);

export const newProjectFields = (store, path, asked) => lifecycles.newFields(notesOf(store), { ...asked, path });

export const newProjectLines = (store, path, { scope, rules, overrides, ...asked }) =>
  lifecycles.newLines(notesOf(store, { scope, rules, overrides }), { ...asked, path, by: scope });

// The rules themselves are the app's own, in `packages/projects/rules`. The gateway's files reach them here.
export { lifecycleEvidenceProblem, withLifecycleColumns } from "../../../../packages/projects/rules/lifecycleEvidence.js";
export { keepLifecycleComments } from "../../../../packages/projects/rules/lifecycleComments.js";
export { LIFECYCLE_FILE, lifecycleCopy, templateCandidates } from "../../../../packages/projects/rules/newLifecycle.js";
export { missingFields, missingFieldsLine, projectFieldsApply, withOwner } from "../../../../packages/projects/rules/newProject.js";
export { closePlanning, planningFactsReady, samePlanningFacts } from "../../../../packages/projects/planningClose.js";
