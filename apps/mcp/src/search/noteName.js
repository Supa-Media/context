/**
 * The name a person calls a note by, from its path.
 *
 * It is the file's own name, except for the note that stands for its folder (`about.md`, `index.md`, `README.md`):
 * nobody calls `projects/instant-pages/about.md` "about", they call it "instant pages", so its folder's name comes
 * first. The word index, the name search and the title evidence all read names here, so they cannot disagree.
 *
 * Why (the search audit, 2026-12-29): on 53 questions about our own notes the right one came first for 27, and many of
 * the misses were a project's `about.md` whose heading said something other than the project's name.
 */

const FOLDER_NOTE = /^(about|index|readme)$/i;

/** A note's file name without its folders and its extensions (`.md`, `.page.md`, `.excalidraw.md`), or `""`. */
export function fileNameOf(path) {
  if (typeof path !== "string") return "";
  const base = path.slice(path.lastIndexOf("/") + 1);
  return base.replace(/(\.(page|excalidraw))?\.md$/i, "");
}

/** Whether the note at `path` stands for the folder it is in. A workspace's own front page (no folder, or only `@name/`) does not. */
export function isFolderNote(path) {
  if (!FOLDER_NOTE.test(fileNameOf(path))) return false;
  const folder = path.split("/").at(-2);
  return Boolean(folder) && !folder.startsWith("@");
}

/** The words a note is named by: `instant-pages about` for `projects/instant-pages/about.md`, else the file name. */
export function noteName(path) {
  const name = fileNameOf(path);
  return isFolderNote(path) ? `${path.split("/").at(-2)} ${name}` : name;
}
