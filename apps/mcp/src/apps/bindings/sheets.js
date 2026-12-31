import { inProjectsFolder } from "../../projects/sheetFolders.js";

// Whether a CSV file that carries a name an app declared is in that app's own folders (`../sheetCheck.js`):
// `{<app id>: async (store, path) => boolean}`. A person's own file of the same name elsewhere is nobody's.
export const sheetFolders = Object.freeze({ projects: inProjectsFolder });
