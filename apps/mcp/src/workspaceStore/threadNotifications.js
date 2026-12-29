/** A private wake is a pointer, never a copy of the request. Only the verified
 * Tex callback receives one. Its acceptance is not an acknowledgement. */
import { hasTable } from "./hasTable.js";

const MINUTE = 60_000;
const TABLE = "ws_thread_notifications";

export function queueThread(sql, owner, { bot, botId, userId, ticket, thread, requestId }) {
  sql.exec(`CREATE TABLE IF NOT EXISTS ws_thread_notifications (
    owner TEXT, id TEXT, request TEXT, ticket TEXT NOT NULL, destination TEXT NOT NULL,
    due INTEGER, tries INTEGER NOT NULL, PRIMARY KEY(owner,id,request))`);
  sql.exec("CREATE INDEX IF NOT EXISTS ws_thread_due ON ws_thread_notifications(due)");
  const destination = JSON.stringify({ bot, botId, userId, ticket, thread, requestId });
  sql.exec("INSERT OR REPLACE INTO ws_thread_notifications VALUES (?,?,?,?,?,?,0)",
    owner, thread.id, requestId, ticket, destination, Date.now() + 2 * MINUTE);
}

export function acknowledgeThread(sql, owner, id, requestId, ticket) {
  sql.exec("DELETE FROM ws_thread_notifications WHERE owner=? AND id=? AND request=? AND ticket=?",
    owner, id, requestId, ticket);
}

export function threadDue(sql) {
  if (!hasTable(sql, TABLE)) return null;
  return sql.exec("SELECT MIN(due) AS at FROM ws_thread_notifications WHERE due IS NOT NULL").toArray()[0]?.at ?? null;
}

export async function notifyThreads(store, at) {
  const { sql } = store;
  if (!hasTable(sql, TABLE)) return;
  const due = sql.exec("SELECT * FROM ws_thread_notifications WHERE due<=? ORDER BY due LIMIT 8", at).toArray();
  await Promise.all(due.map(async row => {
    // Claim synchronously before I/O. A crash is retried. A newer correction
    // or an acknowledgement during the call supersedes this lease.
    const where = " WHERE owner=? AND id=? AND request=? AND ticket=?";
    const keys = [row.owner, row.id, row.request, row.ticket];
    const tries = row.tries + 1;
    const next = tries >= 8 ? null : at + Math.min(15, 2 ** tries) * MINUTE;
    sql.exec("UPDATE ws_thread_notifications SET due=?, tries=?" + where, next, tries, ...keys);
    try {
      const taken = await store.notifyThread?.(JSON.parse(row.destination));
      if (taken === true && next !== null && hasTable(sql, TABLE)) {
        sql.exec("UPDATE ws_thread_notifications SET due=?" + where + " AND tries=?", at + 10 * MINUTE, ...keys, tries);
      }
    } catch { /* Fresh authorization will be required on the next attempt. No public fallback. */ }
  }));
}
