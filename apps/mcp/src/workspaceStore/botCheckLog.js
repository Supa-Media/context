/**
 * Every check-in kept for a while, so the live office can replay a past day's bot status (Supa HQ office replay,
 * Dev2, 2026-12-16: "add a way to replay previous days"). `ws_bot_checks` keeps only each bot's last one; this log
 * keeps each, by mail name and time, for `CHECKS_KEPT_MS`. Names and times only.
 */

/** Check-ins older than this go. */
export const CHECKS_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
/** One check-in log read hands back at most this many. */
export const MAX_CHECKS_READ = 5000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const made = new WeakSet();
let writes = 0;

function prepare(sql) {
  if (made.has(sql)) return;
  sql.exec("CREATE TABLE IF NOT EXISTS ws_bot_check_log (bot TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (bot, at))");
  made.add(sql);
}

/** `bot` checked in at `at`. Never fails the check-in it rides on. */
export function logCheck(sql, bot, at) {
  try {
    if (typeof bot !== "string" || bot === "" || !Number.isFinite(at)) return;
    at = Math.floor(at);
    prepare(sql);
    sql.exec("INSERT OR IGNORE INTO ws_bot_check_log (bot, at) VALUES (?, ?)", bot, at);
    if ((writes += 1) % 200 === 1) sql.exec("DELETE FROM ws_bot_check_log WHERE at < ?", at - CHECKS_KEPT_MS);
  } catch {
    // The last check-in is still kept in `ws_bot_checks`; only the replay misses this one.
  }
}

/** Check-ins in `[from, to]`, oldest first: `[{bot, at}]`. */
export function checksBetween(sql, from, to) {
  prepare(sql);
  return all(sql.exec("SELECT bot, at FROM ws_bot_check_log WHERE at >= ? AND at <= ? ORDER BY at, bot LIMIT ?", from, to, MAX_CHECKS_READ)).map((row) => ({ bot: row.bot, at: Number(row.at) }));
}
