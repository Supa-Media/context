/** Which `lifecycle.csv` is a project's (`packages/projects/roots.js`), over the notes of one store. */
import * as roots from "../../../../packages/projects/roots.js";
import { projectWorkspace } from "./workspace.js";

export const inProjectsFolder = (store, path) => roots.inProjectsFolder(projectWorkspace(store), path);
