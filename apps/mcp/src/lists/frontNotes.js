/** A folder's front note, the one that speaks for it, in the order `FRONT_NOTES` gives. Pure, and no app's own. */
import { FRONT_NOTES } from "./grammar.js";

const ORDER = FRONT_NOTES.map((name) => name.toLowerCase());
const FRONT = new Set(ORDER);

/** Whether `name`, a file's name alone, is one a folder's front note may have. */
export const isFrontName = (name) => FRONT.has(name.toLowerCase());

/** The paths a folder's front note may be at, in the order the first one that exists wins. */
export function frontNoteCandidates(folder) {
  return FRONT_NOTES.map((name) => `${folder}/${name}`);
}

/** Of `paths` (the notes that exist in one folder), its front note: the first in `FRONT_NOTES` order, or null. */
export function frontNoteOf(paths) {
  const byName = new Map(paths.map((path) => [path.slice(path.lastIndexOf("/") + 1).toLowerCase(), path]));
  for (const name of ORDER) if (byName.has(name)) return byName.get(name);
  return null;
}

/** What a note stands for: a front note's folder (`projects/x/about.md` is `projects/x`), else the note itself. */
export function frontNoteHome(path) {
  const slash = path.lastIndexOf("/");
  return slash > 0 && isFrontName(path.slice(slash + 1)) ? path.slice(0, slash) : path;
}
