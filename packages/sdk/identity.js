// The server owns this ID. A front matter "id" is editable data and a
// version can be shared by two different notes with identical Markdown.
export function sameNote(expected, actual) {
  return typeof expected === "string" && expected.length > 0 && expected === actual;
}

/** Bind a single conditional save to the ID the client selected. The path
 * is still needed for permissions. A moved note must be opened again.
 * The host's keyed view reuses this exact row for every step of the write. */
export async function noteWriteTarget(store, path, noteId) {
  if (!noteId || typeof store?.oneWrite !== "function") return null;
  const view = store.oneWrite(store, path);
  return sameNote(noteId, await view.noteIdAt?.(path)) ? view : null;
}
