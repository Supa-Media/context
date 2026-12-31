import { DEFAULT_PROJECT_ROOTS, projectRoots } from "./rules/projectPlace.js";

/** The projects folders of a workspace: the usual two, and the folder doing the projects job there. */
export async function projectRootsOf(notes) {
  const job = await notes.folderFor("projects");
  return projectRoots(job === null ? [] : [job]);
}

const within = (path, roots) => {
  const tail = path.toLowerCase().replace(/^archive\//, "");
  return roots.some((root) => tail.startsWith(`${root.toLowerCase()}/`));
};

/**
 * Whether the `lifecycle.csv` at `path` is a project's: one in a projects folder, archived or not, however deep, the
 * shared template in the folder itself included. Anyone's own file of that name elsewhere is an ordinary CSV. The usual
 * folders first: only a file outside them asks which folder does the projects job here.
 */
export const inProjectsFolder = async (notes, path) => within(path, DEFAULT_PROJECT_ROOTS) || within(path, await projectRootsOf(notes));
