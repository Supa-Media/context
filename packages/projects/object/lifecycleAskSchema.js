/** Queue storage and upgrades for pre-existing workspace objects. */
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
export const SCHEMA = [
  // Each sheet read here: its row's etag when it was read, so a sweep knows which saves it has not seen.
  "CREATE TABLE IF NOT EXISTS ws_lifecycle_files (note_id TEXT PRIMARY KEY, path TEXT NOT NULL, etag TEXT, at INTEGER NOT NULL)",
  // One row per sheet, step and bot it waits on: what the check-in line says. `roles` and `via` are comma lists.
  "CREATE TABLE IF NOT EXISTS ws_lifecycle_asks (note_id TEXT NOT NULL, step TEXT NOT NULL, bot TEXT NOT NULL, path TEXT NOT NULL, project TEXT NOT NULL, step_name TEXT NOT NULL, roles TEXT NOT NULL, via TEXT NOT NULL DEFAULT '', due INTEGER, since INTEGER NOT NULL, PRIMARY KEY (note_id, step, bot))",
  // A name an open step waits on that reaches no inbox.
  "CREATE TABLE IF NOT EXISTS ws_lifecycle_unknown (note_id TEXT NOT NULL, step TEXT NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL, step_name TEXT NOT NULL, PRIMARY KEY (note_id, step, name))",
];
/** The unblock note's columns on `ws_lifecycle_asks`, added to a table made before them. */
const NOTE_COLUMNS = ["owner TEXT NOT NULL DEFAULT ''", "state TEXT NOT NULL DEFAULT ''", "done_when TEXT NOT NULL DEFAULT ''", "prompt TEXT NOT NULL DEFAULT ''", "step_assigned INTEGER NOT NULL DEFAULT 0", "expects TEXT"];
export function addNoteColumns(db) {
  const have = new Set(all(db.exec("PRAGMA table_info(ws_lifecycle_asks)")).map((column) => column.name));
  for (const column of NOTE_COLUMNS) {
    if (!have.has(column.split(" ")[0])) db.exec(`ALTER TABLE ws_lifecycle_asks ADD COLUMN ${column}`);
  }
  // The rules a sheet was last read under ("pinned" or ""): a sheet read under the other is read again by the sweep,
  // so turning the flag on or off reaches every sheet without waiting for its next save.
  const files = new Set(all(db.exec("PRAGMA table_info(ws_lifecycle_files)")).map((column) => column.name));
  if (!files.has("mode")) db.exec("ALTER TABLE ws_lifecycle_files ADD COLUMN mode TEXT NOT NULL DEFAULT ''");
}

/** When each project's page was last saved here (`projectStalls.js` writes it; its row in `projectIndex.js` reads it). */
export const PROJECT_SAVES = "CREATE TABLE IF NOT EXISTS ws_project_saves (note_id TEXT PRIMARY KEY, at INTEGER NOT NULL)";
/** Small facts of this app's own upkeep: when a look last ran, when the next is due (`projectStalls.js`, `stepsKept.js`). */
export const PROJECT_META = "CREATE TABLE IF NOT EXISTS ws_project_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)";
/** Open lifecycle steps by their sheet's path (`lifecycleAsks.js`), as a project's row and a check-in look them up. */
export const ASKS_BY_SHEET = "CREATE INDEX IF NOT EXISTS ws_lifecycle_asks_path ON ws_lifecycle_asks (path)";
