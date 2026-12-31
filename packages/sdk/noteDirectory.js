import { normalizePath } from "../shared/src/texContract/notePath.cjs";

// notes.query covers a single level. A directory such as Meetings also needs
// moved notes, headings and task counts. Request only the existing indexed
// tree projection. The host owns authorization and legacy workspace handoff.
export async function readNoteDirectory(readPage, include = () => true) {
  const rows = [];
  const seen = new Set();
  let complete = true;
  let cursor;
  for (let n = 0; n < 50; n++) {
    const page = await readPage({ folder: "", subfolders: true, ...(cursor ? { cursor } : {}) });
    if (page?.available !== true || !Array.isArray(page.notes) || !Array.isArray(page.missing)) {
      throw new Error("note_directory_unavailable");
    }
    if (page.missing.length) complete = false;
    for (const row of page.notes) {
      if (!row || typeof row.path !== "string" || typeof row.props !== "string") throw new Error("invalid_note_row");
      const { properties = {}, heading, tasks } = JSON.parse(row.props);
      if (!properties || typeof properties !== "object" || Array.isArray(properties)) throw new Error("invalid_note_properties");
      if (!include(row.path, properties)) continue;
      rows.push({
        path: row.path, properties,
        ...(typeof row.noteId === "string" ? { noteId: row.noteId } : {}),
        heading: typeof heading === "string" ? heading : null,
        ...(Number.isSafeInteger(tasks?.open) && Number.isSafeInteger(tasks?.done)
          ? { tasks: { open: tasks.open, done: tasks.done } } : {}),
      });
    }
    if (page.cursor === null) return { rows, complete };
    if (!page.cursor || typeof page.cursor !== "string" || seen.has(page.cursor)) throw new Error("invalid_directory_cursor");
    seen.add(page.cursor);
    cursor = page.cursor;
  }
  return { rows, complete: false };
}

// A folder-scoped directory can span several levels and needs the original
// indexed facts (including lede, byte count and modification time). Keep the
// host's page transport separate so one walk stays on the authorized reader.
export async function readFolderDirectory(folder, readPage) {
  if (!folder || normalizePath(folder) !== folder || folder.startsWith("@") || folder.split("/").some(part => part.startsWith("."))) {
    throw new TypeError("Expected a folder in this workspace");
  }
  const inFolder = path => typeof path === "string" && path.startsWith(folder + "/") && normalizePath(path) === path;
  const notes = [];
  const seen = new Set();
  let missing = 0;
  let cursor;
  for (let n = 0; n < 40; n++) {
    const page = await readPage({ folder, subfolders: true, ...(cursor ? { cursor } : {}) });
    if (page?.kind !== "folderNotes") throw new Error("invalid_directory_page");
    if (page.available === false) return null;
    if (page.available !== true || !Array.isArray(page.notes) || !Array.isArray(page.missing) || !page.missing.every(inFolder)) {
      throw new Error("invalid_directory_page");
    }
    missing += page.missing.length;
    for (const row of page.notes) {
      if (!inFolder(row?.path) || typeof row.props !== "string") throw new Error("invalid_note_row");
      notes.push({
        path: row.path, props: row.props,
        ...(Number.isFinite(row.updatedAt) ? { updatedAt: row.updatedAt } : {}),
        ...(Number.isFinite(row.size) ? { size: row.size } : {}),
      });
    }
    if (page.cursor === null) return { notes, missing, truncated: false };
    if (!page.cursor || typeof page.cursor !== "string" || seen.has(page.cursor)) throw new Error("invalid_directory_cursor");
    seen.add(page.cursor);
    cursor = page.cursor;
  }
  return { notes, missing, truncated: true };
}
