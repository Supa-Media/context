/**
 * Stable note ids and the key each note's bytes live at. A `nodes` row gets its
 * `noteId` the moment it is inserted and keeps it for as long as the note is
 * that note. One implementation for the control plane and the gateway's store
 * seam, which mints a note's id itself before writing its bytes.
 */
export { idKeyFor, isNoteId, newNoteId } from "../../../../mcp/src/store/noteIdKeys.js";
