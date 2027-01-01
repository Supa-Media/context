/** When each project's page was last saved here (`projectStalls.js` writes it; its row in `projectIndex.js` reads it). */
export const PROJECT_SAVES = "CREATE TABLE IF NOT EXISTS ws_project_saves (note_id TEXT PRIMARY KEY, at INTEGER NOT NULL)";
/** Small facts of this app's own upkeep: when a look last ran, when the next is due (`projectStalls.js`, `stepsLook.js`). */
export const PROJECT_META = "CREATE TABLE IF NOT EXISTS ws_project_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)";
