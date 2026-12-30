/** Private Tex thread records follow the lifetime of every note they depend on.
 * Erase runs inside the same transaction as the source deletion. A trashed note
 * may still be restored, so only erase (or wiping the workspace) is permanent. */
import { hasTable } from "./hasTable.js";

export function eraseThreads(sql, files) {
  if (!files.length || !hasTable(sql, "ws_thread_sources")) return;
  const pending = hasTable(sql, "ws_thread_notifications");
  for (const { noteId } of files) {
    if (!noteId) continue;
    const targets = sql.exec("SELECT owner,id FROM ws_thread_sources WHERE note=?", noteId).toArray();
    for (const { owner, id } of targets) {
      if (pending) sql.exec("DELETE FROM ws_thread_notifications WHERE owner=? AND id=?", owner, id);
      sql.exec("DELETE FROM ws_thread_commands WHERE owner=? AND id=?", owner, id);
      sql.exec("DELETE FROM ws_thread_events WHERE owner=? AND id=?", owner, id);
      sql.exec("DELETE FROM ws_threads WHERE owner=? AND id=?", owner, id);
      sql.exec("DELETE FROM ws_thread_sources WHERE owner=? AND id=?", owner, id);
    }
  }
}

export function wipeThreads(sql) {
  if (!hasTable(sql, "ws_threads")) return;
  sql.exec("DROP TABLE IF EXISTS ws_thread_notifications");
  sql.exec("DROP TABLE IF EXISTS ws_thread_commands");
  sql.exec("DROP TABLE IF EXISTS ws_thread_events");
  sql.exec("DROP TABLE IF EXISTS ws_thread_sources");
  sql.exec("DROP TABLE IF EXISTS ws_threads");
}
