/**
 * Mail kept inside an app's own folder rather than in a `mail/` folder: which note it is, and who answers it (SUPA-542,
 * `docs/decisions/app-and-console/gateway-app-folders.md`). `bindings/mail.js` lists the apps that have any.
 *
 * An app registers `{id, folderOf, holder}`, both pure, the second optional:
 *  - `folderOf(path)`: the folder whose mail this note is, or null. Its `about.md` says who answers;
 *  - `holder(properties, bots)`: who answers the mail of a folder with this front matter: a bot's name, null for nobody
 *    here, or undefined when the folder isn't this app's, which leaves it to the rule for every other folder.
 */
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
    holder(properties, bots) {
      for (const app of apps) {
        const found = app.holder?.(properties, bots);
        if (found !== undefined) return found;
      }
      return undefined;
    },
  });
}
