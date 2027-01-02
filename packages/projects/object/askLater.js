/**
 * The projects that would ask somebody while Projects is off here, or had asked when it was turned off: a project given
 * to a person (`assigneeRoutes.js`) and one finished for whoever asked for it (`projectFinished.js`). Nobody is asked
 * meanwhile, and each is asked again once Projects is on, if its note still says so. A note and a kind, never a word.
 */

const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_project_ask_later (kind TEXT NOT NULL, note_id TEXT NOT NULL, PRIMARY KEY (kind, note_id))";

export function askLater(db, kind) {
  db.exec(SCHEMA);
  return {
    add: (noteId) => void db.exec("INSERT OR IGNORE INTO ws_project_ask_later (kind, note_id) VALUES (?, ?)", kind, noteId),
    /** All of them, forgotten as they are handed over. */
    take() {
      const notes = db.exec("SELECT note_id FROM ws_project_ask_later WHERE kind = ? ORDER BY note_id", kind).toArray().map((row) => row.note_id);
      db.exec("DELETE FROM ws_project_ask_later WHERE kind = ?", kind);
      return notes;
    },
  };
}
