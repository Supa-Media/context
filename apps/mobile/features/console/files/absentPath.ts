import { dirOf, looseName } from "@context/shared/src/links";

/**
 * Whether no note, and no folder, is at `path` in `paths`, the whole list.
 * Case, spaces, _ and - don't count in the name, as they don't when the press
 * asks the server (`linkedNote.ts`). An empty list says nothing.
 */
export function absentPath(path: string, paths: readonly string[]): boolean {
  if (paths.length === 0 || !path.endsWith(".md")) return false;
  return !placesIn(paths).has(placeOf(path));
}

const placeOf = (path: string): string => {
  const folder = dirOf(path);
  return `${folder}/${looseName(path.slice(folder === "" ? 0 : folder.length + 1).replace(/\.md$/, ""))}`;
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
