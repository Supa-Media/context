/** Stable project ids (`packages/projects/idWork.js`), over the notes of one store. */
import { isSealed } from "../apps/workspaceNotes.js";
import { idWork } from "../../../../packages/projects/idWork.js";
import { projectRootsOf as rootsOf } from "../../../../packages/projects/roots.js";
import { projectWorkspace } from "./workspace.js";

const ids = idWork(isSealed);

export const projectRootsOf = (store) => rootsOf(projectWorkspace(store));
export const projectPathForId = (store, asked) => ids.pathForId(projectWorkspace(store), asked);
export const projectIdForWrite = (store, path, content, stored, isOn) => ids.onWrite(projectWorkspace(store), { path, content, stored }, isOn);
export const projectIdsForCopies = (store, copies, isOn) => ids.onCopy(projectWorkspace(store), copies, isOn);

/** `access` is the writer's `{scope, rules, overrides, tier}`, `tier` the note's own; null where no lifecycle is to follow. */
export const stampProjectIdAfterSave = (store, path, committed, before, access = null, isOn = undefined) =>
  ids.afterSave(projectWorkspace(store, access), { path, committed, before, tier: access?.tier, by: access?.scope }, isOn);

export const fillProjectIdsPage = (store, { access = null, ...asked } = {}) => ids.fillPage(projectWorkspace(store, access), asked);
