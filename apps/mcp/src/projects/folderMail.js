/**
 * A project's own mail, `mail.md` in its folder (`packages/shared/src/projectMail.cjs`), as `../apps/folderMail.js` asks
 * for it. Mail addressed to the project went to the owner position when it was sent (`tools/notes/mailProject.js`);
 * `holder` is who hears the rest: the first bot with a card here that its `owner:` names. A person, or a name with no
 * bot card, is nobody here.
 */

import projectMail from "../../../../packages/shared/src/projectMail.cjs";
import { namesIn } from "../../../../packages/shared/src/plainWords.cjs";
import { projectIdNumber } from "./projectPaths.js";

/** The first name in a project's `owner:` that is a bot with a card here, or null. */
function ownerBot(owner, bots) {
  if (typeof bots?.cardOfMail !== "function" || typeof bots?.mailOf !== "function") return null;
  for (const name of namesIn(owner)) {
    if (name.startsWith("@") || /^role\s*:/i.test(name) || name.toLowerCase() === "tex") continue;
    if (bots.cardOfMail(bots.mailOf(name)) != null) return name;
  }
  return null;
}

export const projectFolderMail = Object.freeze({
  id: "projects",
  folderOf: projectMail.projectOfMailNote,
  // A folder whose front note holds a project id.
  holder: (properties, bots) => (projectIdNumber(properties.id) !== null && properties.bot === undefined ? ownerBot(properties.owner, bots) : undefined),
});
