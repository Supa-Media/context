/**
 * Mail kept inside an app's own folder rather than in a `mail/` folder: which note it is, and who answers it (SUPA-542,
 * `docs/decisions/app-and-console/gateway-app-folders.md`). `bindings/mail.js` lists the apps that have any.
 *
 * An app registers `{id, folderOf, heardBy}`, both pure, the second optional:
 *  - `folderOf(path)`: the folder whose mail this note is, or null. Its `about.md` says who answers;
 *  - `heardBy(properties)`: the line of names in a folder's front matter that says who answers its mail, or undefined when
 *    the folder isn't this app's, which leaves it to the rule for every other folder.
 *
 * Who hears it is Context's rule, the same for every app: the first of those names that is a bot with a card here. A
 * person, or a name with no bot card, is nobody here.
 */
import { namesIn } from "../../../../packages/shared/src/plainWords.cjs";

/** The first name in `line` that is a bot with a card here, or null. */
function firstBot(line, bots) {
  if (typeof bots?.cardOfMail !== "function" || typeof bots?.mailOf !== "function") return null;
  for (const name of namesIn(line)) {
    if (name.startsWith("@") || /^role\s*:/i.test(name) || name.toLowerCase() === "tex") continue;
    if (bots.cardOfMail(bots.mailOf(name)) != null) return name;
  }
  return null;
}

export function folderMail(apps) {
  const folderOf = (path) => {
    for (const app of apps) {
      const folder = app.folderOf(path);
      if (folder !== null) return folder;
    }
    return null;
  };
  return Object.freeze({
    folderOf,
    isMail: (path) => folderOf(path) !== null,
    /** A bot's name, null for nobody here, or undefined where the folder is no app's. */
    holder(properties, bots) {
      for (const app of apps) {
        const line = app.heardBy?.(properties);
        if (line !== undefined) return firstBot(line, bots);
      }
      return undefined;
    },
  });
}
