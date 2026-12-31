/** A folder's front note, the one that speaks for it. Pure, and no app's own. */

/**
 * The note that speaks for a folder, first one present wins. A folder is a
 * project when this note has a `status`. See `docs/decisions/folder-lists.md`.
 *
 * All four names mean the same thing (decided by the owner, 2026-10-08:
 * "index = overview = readme = about"). `about.md` is the one this product
 * writes, first so a new one is what a folder page reads; the other three are
 * read forever, because a bucket's existing names are never rewritten.
 */
const FRONT_NOTES = ["about.md", "overview.md", "index.md", "README.md"];

const ORDER = FRONT_NOTES.map((name) => name.toLowerCase());
const FRONT = new Set(ORDER);

/** Whether `name`, a file's name alone, is one a folder's front note may have. */
const isFrontName = (name) => FRONT.has(name.toLowerCase());

/** The paths a folder's front note may be at, in the order the first one that exists wins. */
function frontNoteCandidates(folder) {
  return FRONT_NOTES.map((name) => `${folder}/${name}`);
}

/** Of `paths` (the notes that exist in one folder), its front note: the first in `FRONT_NOTES` order, or null. */
function frontNoteOf(paths) {
  const byName = new Map(paths.map((path) => [path.slice(path.lastIndexOf("/") + 1).toLowerCase(), path]));
  for (const name of ORDER) if (byName.has(name)) return byName.get(name);
  return null;
}

/** What a note stands for: a front note's folder (`projects/x/about.md` is `projects/x`), else the note itself. */
function frontNoteHome(path) {
  const slash = path.lastIndexOf("/");
  return slash > 0 && isFrontName(path.slice(slash + 1)) ? path.slice(0, slash) : path;
}

module.exports = { FRONT_NOTES, isFrontName, frontNoteCandidates, frontNoteOf, frontNoteHome };
