/**
 * The rows under some folders, read through the index on the folded path (`rows.js` `ws_rows_path_folded`), so an ask
 * about a few folders doesn't read every note of the workspace: `{where, binds}` over `column`, or null when a folder
 * can't be told that way. SQLite folds ASCII letters alone, so a folder named with any other is the caller's to look for
 * among every note.
 */
export function folderRanges(folders, column = "r.path") {
  if (folders.length === 0 || folders.some((folder) => !/^[\x20-\x7e]+$/.test(folder))) return null;
  // `0` is the character after `/`: everything under the folder, and nothing beside it.
  const binds = folders.flatMap((folder) => [`${folder.toLowerCase()}/`, `${folder.toLowerCase()}0`]);
  return { where: `AND (${folders.map(() => `(lower(${column}) > ? AND lower(${column}) < ?)`).join(" OR ")})`, binds };
}
