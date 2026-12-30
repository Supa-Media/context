/**
 * The name a person calls a note by, from its path: its folder's name and its file's.
 *
 * Nobody calls `projects/instant-pages/about.md` "about", or `policies/company/creed.md` only "creed": they say
 * "instant pages" and "company creed". The word index asks every word of a query, so a word that was only in the
 * folder's name lost the note. The name search and the title evidence read names here (`noteName`), and the word index
 * and the shared word scale the same name with the folders above it (`indexName`).
 *
 * Why (the search audit, 2026-12-29): on 53 questions about our own notes the right one came first for 27.
 */

const FOLDER_NOTE = /^(about|index|readme)$/i;

/** A note's file name without its folders and its extensions (`.md`, `.page.md`, `.excalidraw.md`), or `""`. */
export function fileNameOf(path) {
  if (typeof path !== "string") return "";
  const base = path.slice(path.lastIndexOf("/") + 1);
  return base.replace(/(\.(page|excalidraw))?\.md$/i, "");
}

/** The folder a note is directly in, or `""` at the top of a workspace (`@name/` is a workspace, not a folder). */
export function folderOf(path) {
  const folder = typeof path === "string" ? (path.split("/").at(-2) ?? "") : "";
  return folder.startsWith("@") ? "" : folder;
}

/** The words a note is named by: `company creed` for `policies/company/creed.md`; a note in no folder, its file name. */
export function noteName(path) {
  return [folderOf(path), fileNameOf(path)].filter(Boolean).join(" ");
}

/**
 * The words the word index files a note under: its name, after every folder above it but the top one. Someone looking
 * for `areas/bible-study/luke/luke-4.md` says "bible study on luke", and no word of the note says "study". The top
 * folder sorts a workspace (`projects/`, `areas/`, `bots/`) and names nothing, so it counts only for a note directly in it.
 */
export function indexName(path) {
  if (typeof path !== "string") return "";
  const folders = path.split("/").slice(0, -1);
  if (folders[0]?.startsWith("@")) folders.shift();
  return [...folders.slice(1, -1), noteName(path)].filter(Boolean).join(" ");
}

/** The name that is the note's own: its file's, or its folder's for the note that stands for it (`about.md`, `index.md`, `README.md`). */
export function ownName(path) {
  const name = fileNameOf(path);
  return FOLDER_NOTE.test(name) ? folderOf(path) || name : name;
}
