/**
 * One answer about where a note's bytes live, checked before the id layer acts on it (`store/idLayout.js`, and
 * `docs/decisions/storage-and-credentials/notes-by-id.md`).
 */
import { isIdKey } from "../privacy/engine.js";
import { isNoteId } from "../store/noteIdKeys.js";

function text(value) {
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * One `notes` entry as the id layer may act on it, or `null`. A keyed entry
 * needs a real id key and a version; anything malformed is dropped (the lookup
 * then names no note there, so a read finds nothing). A row the control plane
 * says is still at its path is carried as `{state: "path"}` only so the layer
 * can refuse it.
 */
export function narrowNote(entry) {
  if (!entry || typeof entry !== "object") return null;
  switch (entry.state) {
    case "keyed": {
      const etag = text(entry.etag);
      if (!isIdKey(entry.key) || etag === null) return null;
      return {
        state: "keyed",
        key: entry.key,
        etag,
        ...(isNoteId(entry.noteId) ? { noteId: entry.noteId } : {}),
        ...(Number.isFinite(entry.size) ? { size: entry.size } : {}),
        ...(text(entry.legacyEtag) === null ? {} : { legacyEtag: entry.legacyEtag }),
      };
    }
    case "path":
      return { state: "path" };
    case "gone":
      return { state: "gone" };
    case "folder":
      return { state: "folder" };
    default:
      return null;
  }
}
