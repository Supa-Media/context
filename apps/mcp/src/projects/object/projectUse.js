// What of the Projects app a workspace uses, for `appUsed` (`apps/objectFacts.js`). A projects folder and the numbers
// its projects were given are not use: both come from having the folder while the app was on (Dev2, 2026-12-31: "24/111
// workspaces don't use the projects app, they use the project folder").
import { hasTable } from "../../workspaceStore/hasTable.js";
import { projectOfLifecycle } from "./lifecycleAsks.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const SHEETS = "SELECT path FROM ws_rows INDEXED BY ws_rows_sheets WHERE gone = 0 AND kind = 'file' AND lower(substr(path, -13)) = 'lifecycle.csv'";

/**
 * Any of, reading and never writing:
 *  - `lifecycle`: a project outside the archive has a lifecycle sheet;
 *  - `steps`: an open step of a sheet still there waits on a person;
 *  - `alerts`: a stall alert reached a bot in the last 30 days (`projectStalls.js` keeps them that long).
 */
export function projectUse(sql, roots) {
  // A table is made by the part of the object that fills it, which may not have run.
  const holds = (table, where) => hasTable(sql, table) && all(sql.exec(`SELECT 1 FROM ${table} WHERE ${where} LIMIT 1`)).length > 0;
  return [
    ...(all(sql.exec(SHEETS)).some(({ path }) => projectOfLifecycle(path, roots) !== null) ? ["lifecycle"] : []),
    ...(holds("ws_step_requests", "note_id IN (SELECT note_id FROM ws_rows WHERE gone = 0)") ? ["steps"] : []),
    ...(holds("ws_project_stalls", "alerted_at IS NOT NULL AND (owner_bot IS NOT NULL OR dead_bot IS NOT NULL)") ? ["alerts"] : []),
  ];
}
