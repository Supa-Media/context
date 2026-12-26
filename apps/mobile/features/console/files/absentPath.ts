import { isNotePath, withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import { dirOf, looseName, normalizeSegments, styleOf } from "@context/shared/src/links";

/**
 * Whether no note, and no folder, is at `path` in `paths`, the whole list.
 * Case, spaces, _ and - don't count in the name, as they don't when the press
 * asks the server (`linkedNote.ts`). An empty list says nothing.
 */
export function absentPath(path: string, paths: readonly string[]): boolean {
  if (paths.length === 0 || !isNotePath(path)) return false;
  return !placesIn(paths).has(placeOf(path));
}

const placeOf = (path: string): string => {
  const folder = dirOf(path);
  const name = path.slice(folder === "" ? 0 : folder.length + 1);
  // Only a note's ending goes: `plan.csv` is not the note `plan`.
  return `${folder}/${looseName(isNotePath(name) ? withoutTextExtension(name) : name)}`;
};

/** Kept per list: it is asked for every link at every keystroke, and the list changes rarely. */
const known = new WeakMap<readonly string[], Set<string>>();

function placesIn(paths: readonly string[]): Set<string> {
  const before = known.get(paths);
  if (before !== undefined) return before;
  const places = new Set<string>();
  for (const path of paths) {
    places.add(placeOf(path));
    for (let folder = dirOf(path); folder !== ""; folder = dirOf(folder)) places.add(placeOf(folder));
  }
  known.set(paths, places);
  return places;
}

/** Whether a link written as a path climbs above the top of the workspace, like `../../../x`: it can never open a note. */
export function aboveTop(target: string, from: string): boolean {
  const style = styleOf(target);
  if (style === "bare" || target.startsWith("//") || /^[a-z][a-z0-9+.-]*:/i.test(target)) return false;
  return normalizeSegments([...(style === "relative" ? dirOf(from).split("/") : []), ...target.split("/")]) === null;
}
