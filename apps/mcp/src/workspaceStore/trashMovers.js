/**
 * Who moved each stamp folder of the trash into it (`.context/trash/<stamp>`), kept by the workspace object beside its
 * rows. Convex reads this from its audit trail (`lib/trash/bin.ts`, `trashedItemOf`); the object has no trail, so a
 * trash records the mover here in the same transaction that moves the rows (`treeWrites.js`). A stamp folder with no
 * record answers no mover: the Trash list then says the trash is not the caller's, as Convex does when its trail does
 * not say.
 *
 * Pure over a `sql` with the Durable Object's shape, as `rows.js` is. The table is made on first use.
 */

const SCHEMA = `CREATE TABLE IF NOT EXISTS ws_trash_movers (folder TEXT PRIMARY KEY, user_id TEXT, trash TEXT)`;

/** Folders read in one query: well under the object's bound-parameter limit. */
const GET_BATCH = 100;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

export function trashMovers(sql) {
  sql.exec(SCHEMA);
  return {
    /**
     * Records what was moved into `folder` (a stamp folder): its trash key (`.context/trash/<stamp>/<path>`, the note
     * or folder itself, as Convex's trail names it) and `userId`, who moved it, or null for a call that names nobody.
     */
    put(folder, { trash, userId = null }) {
      sql.exec(
        "INSERT INTO ws_trash_movers (folder, user_id, trash) VALUES (?, ?, ?) ON CONFLICT(folder) DO UPDATE SET user_id = excluded.user_id, trash = excluded.trash",
        folder,
        userId,
        trash,
      );
    },
    /** The record of each of `folders` that has one, as a Map from folder to `{userId, trash}`. */
    get(folders) {
      const found = new Map();
      const wanted = [...new Set(folders)];
      for (let at = 0; at < wanted.length; at += GET_BATCH) {
        const batch = wanted.slice(at, at + GET_BATCH);
        const marks = batch.map(() => "?").join(", ");
        for (const row of all(sql.exec(`SELECT folder, user_id, trash FROM ws_trash_movers WHERE folder IN (${marks})`, ...batch))) {
          found.set(row.folder, { userId: row.user_id ?? null, trash: row.trash ?? null });
        }
      }
      return found;
    },
    /** Forgets `folder`'s mover: its stamp folder was erased for good. */
    drop(folder) {
      sql.exec("DELETE FROM ws_trash_movers WHERE folder = ?", folder);
    },
  };
}
