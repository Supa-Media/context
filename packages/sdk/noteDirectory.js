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
