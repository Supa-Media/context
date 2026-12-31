import { projectRoots } from "./rules/projectPlace.js";

/** The projects folders of a workspace: the usual two, and the folder doing the projects job there. */
export async function projectRootsOf(notes) {
  const job = await notes.folderFor("projects");
  return projectRoots(job === null ? [] : [job]);
}
