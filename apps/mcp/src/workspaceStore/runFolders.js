/**
 * Which bot run may read its own private folder here (`docs/decisions/privacy-and-sharing/bots-own-folder.md`): one row
 * a run's grant, naming the folder, kept in the workspace's own object.
 *
 * A grant names its bot by mail name alone, and an editor can write a second card under that name. So the gateway
 * records the folder as the run starts, once it has checked that the card starting it is the one in that folder
 * (`botRunner/gate.js` `openForBot`), and the agents' door asks for it on each call (`http/agentSession.js`). A run with
 * no row reads no private folder, whatever is written there later. A grant id is an id, never a credential.
 */

export const RUN_FOLDER_OPS = Object.freeze({ KEEP: "ws.runfolder.keep", OF: "ws.runfolder.of", RECENT: "ws.runfolder.recent" });

const SCHEMA = "CREATE TABLE IF NOT EXISTS ws_run_folders (grant_id TEXT PRIMARY KEY, folder TEXT NOT NULL, until INTEGER NOT NULL)";
/** The longest a row opens its folder, past any run's grant (`apps/convex/functions/lib/botRunGrants.ts`: two hours). */
export const LONGEST_MS = 3 * 60 * 60 * 1000;

/** How long a row stays after that, so a run's transcript still finds that it read its private folder (`gate.js`). */
export const REMEMBERED_MS = 24 * 60 * 60 * 1000;

const isGrant = (value) => typeof value === "string" && /^[A-Za-z0-9_:.-]{1,128}$/.test(value);
const isFolder = (value) => typeof value === "string" && value.length <= 256 && /^bots\/[a-z0-9-]+\/[a-z0-9-]+$/.test(value);
const rowsOf = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** The rows over a Durable Object's `sql`. `now` is a clock, for the tests. */
export function runFolders(sql, { now = () => Date.now() } = {}) {
  sql.exec(SCHEMA);
  return {
    /** Records the folder `grantId`'s run may read, until `until`; rows long past their time go in the same step. */
    keep(grantId, folder, until) {
      if (!isGrant(grantId) || !isFolder(folder)) return { ok: false };
      const at = now();
      sql.exec("DELETE FROM ws_run_folders WHERE until <= ?", at - REMEMBERED_MS); // full-scan-ok: a day of one person's bot runs
      const ends = Math.min(Number.isFinite(until) ? until : at + LONGEST_MS, at + LONGEST_MS);
      sql.exec("INSERT INTO ws_run_folders (grant_id, folder, until) VALUES (?, ?, ?) ON CONFLICT (grant_id) DO UPDATE SET folder = excluded.folder, until = excluded.until", grantId, folder, ends);
      return { ok: true };
    },
    /** Whether any run held `folder` within the last day. */
    recent(folder) {
      return isFolder(folder) && rowsOf(sql.exec("SELECT 1 AS n FROM ws_run_folders WHERE folder = ? LIMIT 1", folder)).length > 0; // full-scan-ok: a day of one person's bot runs
    },
    /** The folder `grantId`'s run may read now, or null. */
    of(grantId) {
      if (!isGrant(grantId)) return null;
      return rowsOf(sql.exec("SELECT folder FROM ws_run_folders WHERE grant_id = ? AND until > ?", grantId, now()))[0]?.folder ?? null;
    },
  };
}

const OPS = new Set(Object.values(RUN_FOLDER_OPS));
export const isRunFolderOp = (op) => OPS.has(op);

/** `ws.runfolder.keep {grantId, folder, until}` → `{ok}`; `.of {grantId}` → `{folder}`; `.recent {folder}` → `{recent}`. */
export function serveRunFolder(store, op, fields) {
  const folders = runFolders(store.sql);
  if (op === RUN_FOLDER_OPS.RECENT) return { recent: folders.recent(fields.folder) };
  return op === RUN_FOLDER_OPS.KEEP ? folders.keep(fields.grantId, fields.folder, fields.until) : { folder: folders.of(fields.grantId) };
}
