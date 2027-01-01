/**
 * A project's own mail, `mail.md` in its folder (`packages/shared/src/projectMail.cjs`), as the gateway's
 * `apps/folderMail.js` asks for it. Mail addressed to the project went to the owner position when it was sent
 * (`tools/notes/mailProject.js`); its `owner:` line says who hears the rest.
 */
import projectMail from "../shared/src/projectMail.cjs";
import { projectIdNumber } from "./rules/projectPlace.js";

export const projectFolderMail = Object.freeze({
  id: "projects",
  folderOf: projectMail.projectOfMailNote,
  // A folder whose front note holds a project id, and is no bot's own card.
  heardBy: (properties) => (projectIdNumber(properties.id) !== null && properties.bot === undefined ? properties.owner ?? "" : undefined),
});
