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
  const view = store.oneWrite(store);
  return sameNote(noteId, await view.noteIdAt?.(path)) ? view : null;
}

// The object checks the selected row and the document together. Never retry
// a decline or a lost receipt through a path-based or bucket write.
export async function replaceSelectedNote(store, path, { expectedEtag, text, propertySurface = "app", memberEdit }) {
  const answer = await store.replaceInObject?.(path, { expectedEtag, text, onlyCurrent: true, propertySurface, ...(memberEdit !== undefined ? { memberEdit } : {}) });
  if (answer?.served === true) {
    if (answer.error) throw Object.assign(new Error(answer.error.message), { code: answer.error.code });
    if (typeof answer.result?.etag === "string" && typeof answer.result.text === "string") return answer.result;
  }
  // A member's save is judged only by the object that holds the grant: an answer it did not serve is retryable
  // (the object could not judge yet), never a conflict with the note.
  if (memberEdit !== undefined) throw Object.assign(new Error("The workspace object could not judge this save yet."), { code: "MEMBER_EDIT_UNAVAILABLE" });
  throw Object.assign(new Error("The note changed. Refresh the list and try again."), { code: "CONFLICT" });
}
