/**
 * A check-in whose answer was lost, asked again (SUPA-322; `docs/decisions/gateway-protocol/check-in-one-trip.md`).
 * A check-in uses some things up: it moves the bot's last check-in time, and tells each handover notice once. When the
 * gateway never hears the answer it checks in again, with the same `id`, and this is what the first try used up, so
 * the second gives the same previous check-in time and the same notices instead of "Nothing new".
 *
 * Kept per bot and id for `TRY_KEPT_MS`: times and handover row ids only. The notices are read again from their own
 * rows, judged for the reader asking now.
 */

/** The gateway asks again at once, so a try older than this is over. */
export const TRY_KEPT_MS = 10 * 60 * 1000;

const made = new WeakSet();

/** `{ first, start, told }` for `bot`'s check-in `id`, or null for a check-in that names none. */
export function checkTry(sql, bot, id, at) {
  if (typeof id !== "string" || !/^[\w-]{8,64}$/.test(id) || bot === "") return null;
  if (!made.has(sql)) {
    sql.exec("CREATE TABLE IF NOT EXISTS ws_bot_check_tries (bot TEXT NOT NULL, id TEXT NOT NULL, at INTEGER NOT NULL, previous_at INTEGER, told TEXT NOT NULL DEFAULT '[]', PRIMARY KEY (bot, id))");
    sql.exec("CREATE INDEX IF NOT EXISTS ws_bot_check_tries_at ON ws_bot_check_tries (at)");
    made.add(sql);
  }
  sql.exec("DELETE FROM ws_bot_check_tries WHERE at < ?", at - TRY_KEPT_MS);
  const row = sql.exec("SELECT previous_at, told FROM ws_bot_check_tries WHERE bot = ? AND id = ?", bot, id).toArray()[0];
  return {
    /** What an earlier try of this same check-in used up, or null when this is the first. */
    first: row === undefined ? null : { previousAt: row.previous_at === null ? null : Number(row.previous_at), told: JSON.parse(row.told) },
    /** Kept before the check-in is recorded. A later try leaves the first one's time as it was. */
    start: (previousAt) => sql.exec("INSERT OR IGNORE INTO ws_bot_check_tries (bot, id, at, previous_at) VALUES (?, ?, ?, ?)", bot, id, at, previousAt),
    /** The handover rows this check-in told, by id. */
    told: (ids) => {
      if (ids.length > 0) sql.exec("UPDATE ws_bot_check_tries SET told = ? WHERE bot = ? AND id = ?", JSON.stringify(ids), bot, id);
    },
  };
}
