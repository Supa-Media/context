// Which `lifecycle.csv` is a project's: one in a projects folder, archived or not, however deep, the shared template in
// the folder itself included. Anyone's own file of that name elsewhere is an ordinary CSV.
import { DEFAULT_PROJECT_ROOTS } from "./projectPaths.js";
import { projectRootsOf } from "./projectIds.js";

const within = (path, roots) => {
  const tail = path.toLowerCase().replace(/^archive\//, "");
  return roots.some((root) => tail.startsWith(`${root.toLowerCase()}/`));
};

/** The usual folders first: only a file outside them asks which folder does the projects job here. */
export const inProjectsFolder = async (store, path) => within(path, DEFAULT_PROJECT_ROOTS) || within(path, await projectRootsOf(store));
