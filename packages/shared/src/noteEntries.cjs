"use strict";

/**
 * A folder's entries as a list of notes describes it, for a folder whose listing is not at hand: every note directly in
 * it, and every folder directly in it that holds one. A folder holding nothing the reader can see is not an entry: it
 * has nothing to say for itself.
 */
function entriesIn(folder, notes) {
  const prefix = folder === "" ? "" : `${folder}/`;
  const entries = [];
  const folders = new Set();
  for (const note of notes) {
    if (!note.path.startsWith(prefix)) continue;
    const rest = note.path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash === -1) {
      entries.push({ kind: "file", path: note.path, name: rest, ...(note.updatedAt === undefined ? {} : { updatedAt: note.updatedAt }) });
    } else if (!folders.has(rest.slice(0, slash))) {
      folders.add(rest.slice(0, slash));
      entries.push({ kind: "folder", path: `${prefix}${rest.slice(0, slash)}`, name: rest.slice(0, slash) });
    }
  }
  return entries;
}

module.exports = { entriesIn };
