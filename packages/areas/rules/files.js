/** How an area and the files in it are said in a word: its dot, what kind of file each row is, and how many of each. Pure. */

import fileKinds from "../../shared/src/fileKinds.cjs";

const { isNotePath, isSheetPath } = fileKinds;

/**
 * A seat's dot: an empty ring with no owner, amber when its first metric
 * misses its target, else quiet. ("No manager loop", amber for modes without
 * Manager, was removed by the owner on 2026-11-24: modes are labels, never rules.)
 */
export function healthOf(seat, missed = false) {
  if (seat.owner === null) return "ring";
  return missed ? "warn" : "neutral";
}

/** What a row in an area is: a plain folder, a page, a CSV sheet, a note, or another file. */
export function fileKind(entry) {
  if (entry.kind === "folder") return "folder";
  if (entry.name.toLowerCase().endsWith(".page.md")) return "page";
  if (isSheetPath(entry.name)) return "sheet";
  if (isNotePath(entry.name)) return "note";
  return "file";
}

const KIND_WORDS = {
  sheet: ["sheet", "sheets"],
  note: ["note", "notes"],
  folder: ["folder", "folders"],
  page: ["page", "pages"],
  file: ["file", "files"],
};

/** "2 sheets · 1 note · 1 folder": an area's files counted by kind, in the order they first appear. */
export function kindCounts(files) {
  const counts = new Map();
  for (const entry of files) counts.set(fileKind(entry), (counts.get(fileKind(entry)) ?? 0) + 1);
  return [...counts].map(([kind, n]) => `${n} ${KIND_WORDS[kind][n === 1 ? 0 : 1]}`).join(" · ");
}

/** "38 notes": how many notes a plain folder holds, at any depth. */
export function notesUnder(folder, notes) {
  const prefix = `${folder}/`;
  return notes.filter((note) => note.path.startsWith(prefix)).length;
}
