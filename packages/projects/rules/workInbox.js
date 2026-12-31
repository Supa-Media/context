/** The inbox rules (`inbox.js`) over what this app takes for a project, its holder and its lifecycle. */
import { isProjectId } from "../../shared/src/workspaceIds.cjs";
import { projectOfLifecycle } from "../object/lifecycleAsks.js";
import { inboxRules } from "./inbox.js";
import { assigneeOf, isFinished } from "./ownedProjects.js";
import { DEFAULT_PROJECT_ROOTS, PROJECT_ID_KEY, projectPlace } from "./projectPlace.js";

export const workInbox = inboxRules({
  roots: DEFAULT_PROJECT_ROOTS, idKey: PROJECT_ID_KEY, isProjectId, projectPlace, assigneeOf, isFinished, projectOfLifecycle,
});
