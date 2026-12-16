/**
 * Where a position lives. A position is a folder, `organization/positions/<slug>/`, whose `about.md` is its note
 * (title, kind, actor, `reports_to`, `pos:`), and the same folder keeps its memory (`positionMemory.js`): the
 * position's institutional knowledge sits beside its charter, so the next holder finds both in one place. The folder
 * is named by the slug; `pos:` in `about.md` stays the permanent ID.
 *
 * The flat `organization/positions/<slug>.md` came first and is still read, so a workspace can move its notes one at a
 * time. When both forms exist for one slug, the folder wins and the flat note is ignored.
 */
export const POSITIONS_ROOT = "organization/positions";
const NOTE = /^organization\/positions\/([a-z0-9][a-z0-9-]{0,62})(?:\.md|\/about\.md)$/;

/** The note path a new position is written to. */
export function positionNotePath(slug) {
  return `${POSITIONS_ROOT}/${slug}/about.md`;
}

/** The slug of a position note path, folder (`x/about.md`) or flat (`x.md`), or null. */
export function positionSlugOf(path) {
  return typeof path === "string" ? (NOTE.exec(path)?.[1] ?? null) : null;
}

/** Whether `path` is a position's note, in either form. */
export function isPositionNotePath(path) {
  return positionSlugOf(path) !== null;
}

/** Whether two paths name the same position's note: a note moved from `x.md` into `x/about.md` is the same note. */
export function samePositionNote(a, b) {
  if (a === b) return true;
  const slug = positionSlugOf(a);
  return slug !== null && slug === positionSlugOf(b);
}

/** Position note paths with a flat note dropped where its folder's `about.md` also exists. */
export function preferFolders(paths, pathOf = (each) => each) {
  const folders = new Set(paths.map(pathOf).filter((path) => path?.endsWith("/about.md")).map(positionSlugOf));
  return paths.filter((each) => {
    const path = pathOf(each);
    return path?.endsWith("/about.md") || !folders.has(positionSlugOf(path));
  });
}

/**
 * The folder a published seat keeps its memory in: the slug of its note's path, else its slug alias, else its ID.
 * A rename moves the folder; the chart's next publish carries the new path.
 */
export function folderOfSeat(seat) {
  return positionSlugOf(seat?.path) ?? seat?.aliases?.find((alias) => !/^pos-[0-9]+$/.test(alias)) ?? seat?.id ?? null;
}
