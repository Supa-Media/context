"use strict";

/**
 * A project's one mail note (Dev2, 2026-12-16: "it makes sense to colocate mail with the project"): mail about a
 * project lives with the project, in `mail.md` directly inside its folder (`projects/<slug>/mail.md`, and the same in a
 * nested project folder such as `areas/<area>/projects/<slug>/mail.md` or a sub-project's own folder). It is agent mail
 * like `<folder>/mail/<name>.md`: every reader of agent mail (the gateway's watcher, orient, the app's Mail page)
 * recognises it by this shape alone, and its folder's front note (`about.md`) names who answers it, the project owner.
 *
 * Only a folder under a projects folder counts (`projects/` or `1-projects/`, anywhere in the path); a note named
 * `mail.md` anywhere else is an ordinary note. A note under `archive/` is a record, never live mail. Its own module so
 * the app and the gateway read one rule.
 */

/** `…/projects/<slug>[/<sub>…]/mail.md`, the folder that holds it in group 1. */
const PROJECT_MAIL_NOTE = /^((?:.+\/)?(?:projects|1-projects)\/(?:[^/]+\/)*[^/]+)\/mail\.md$/i;

/** The project folder whose mail `path` is, or null: `projects/velocity/mail.md` → `projects/velocity`. */
function projectOfMailNote(path) {
  if (typeof path !== "string" || path.startsWith("archive/")) return null;
  const match = PROJECT_MAIL_NOTE.exec(path);
  if (match === null) return null;
  const folder = match[1];
  // A `mail/` folder's own note (`projects/x/mail/mail.md`) is that folder's mail, not a project's.
  const leaf = folder.slice(folder.lastIndexOf("/") + 1).toLowerCase();
  if (leaf === "mail" || leaf === "projects" || leaf === "1-projects") return null;
  return folder;
}

/** Whether `path` is a project's mail note. */
const isProjectMailNote = (path) => projectOfMailNote(path) !== null;

/** The mail note of the project kept in `folder`. */
const projectMailPath = (folder) => `${String(folder).replace(/\/+$/, "")}/mail.md`;

/** `project:SUPA-12` → `SUPA-12`, or null when `to` is no project address. */
function projectAddressOf(to) {
  if (typeof to !== "string") return null;
  const match = /^\s*project\s*:\s*([A-Za-z][A-Za-z0-9]*-\d+)\s*$/.exec(to);
  return match === null ? null : match[1].toUpperCase();
}

module.exports = { isProjectMailNote, projectAddressOf, projectMailPath, projectOfMailNote };
