/**
 * The package's rules under one gateway path, for the gateway's own tests and simulators: outside this folder nothing
 * there may name a package.
 */
export { decisionPatch, decisionRow } from "../../../../packages/projects/rules/decisionPatch.js";
export { holderOf, isPutOff, MAX_OWNED, ownedProjects, triageAsk } from "../../../../packages/projects/rules/ownedProjects.js";
export { projectColumns } from "../../../../packages/projects/rules/projectColumns.js";
export { roomNow } from "../../../../packages/projects/rules/projectRoom.js";
export { frontMatterValue, projectAboutNote, readOpenProject } from "../../../../packages/projects/create.js";
export { isResting, nextStepAfter, ownerWords, projectSteps, stalledStep } from "../../../../packages/projects/rules/projectTimeline.js";
export { readRun, seatStepProblem, writeRun } from "../../../../packages/projects/rules/seatSteps.js";
export { AWAY_MS, BOUNCE_MS, BOUNCES, LIMIT_MS, raisedAsk } from "../../../../packages/projects/rules/standingStill.js";
export * from "../../../../packages/projects/rules/projectPlace.js";
export { isProjectId, workspaceIdPrefix as projectIdPrefix } from "../../../../packages/shared/src/workspaceIds.cjs";
export { diagnoseProject } from "../../../../packages/projects/diagnoseProject.js";
export { projectsApp } from "../../../../packages/projects/manifest.js";
export { projectDirectoryIndex } from "../../../../packages/projects/workspace.js";
export { unreadLifecycles } from "../../../../packages/projects/unreadLifecycles.js";
/** The paper rehearsal of a project's approvals, for `scripts/rehearse-routing.mjs` and the tests of who may decide. */
export { rehearsal } from "../../../../packages/projects/rehearsal.js";
