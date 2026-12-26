/**
 * Every check-in kept for a while, so the live office can replay a past day's bot status (Supa HQ office replay,
 * Dev2, 2026-12-16: "add a way to replay previous days"). `ws_bot_checks` keeps only each bot's last one; this log
 * keeps each, by mail name and time, for `CHECKS_KEPT_MS`. Names and times only.
 */

/** Check-ins older than this go. */
export const CHECKS_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
/** One bot's read hands back at most this many. */
export const MAX_CHECKS_READ = 2000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const made = new WeakSet();
let writes = 0;

function prepare(sql) {
  if (made.has(sql)) return;
  sql.exec("CREATE TABLE IF NOT EXISTS ws_bot_check_log (bot TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (bot, at))");
  made.add(sql);
}

/**
 * Drop every check-in before `before`. Bot by bot, each found by the key, a bot that is gone too: by time alone it read
 * the whole log, 66,000 rows in a busy workspace, each time.
 */
export function forget(sql, before) {
  const nextBot = "SELECT bot FROM ws_bot_check_log WHERE bot > ? ORDER BY bot LIMIT 1";
  for (let row = all(sql.exec(nextBot, ""))[0]; row !== undefined; row = all(sql.exec(nextBot, row.bot))[0]) {
    sql.exec("DELETE FROM ws_bot_check_log WHERE bot = ? AND at < ?", row.bot, before);
  }
}

/** `bot` checked in at `at`. Never fails the check-in it rides on. */
export function logCheck(sql, bot, at) {
  try {
    if (typeof bot !== "string" || bot === "" || !Number.isFinite(at)) return;
    at = Math.floor(at);
    prepare(sql);
    sql.exec("INSERT OR IGNORE INTO ws_bot_check_log (bot, at) VALUES (?, ?)", bot, at);
    if ((writes += 1) % 200 === 1) forget(sql, at - CHECKS_KEPT_MS);
  } catch {
    // The last check-in is still kept in `ws_bot_checks`; only the replay misses this one.
  }
}

/** Every check-in of one bot in `[from, to]`, oldest first, none sooner than `apart` after the last. */
export function checksOf(sql, bot, from, to, apart = 1) {
  prepare(sql);
  const out = [];
  // One row a step, by the key: a bot that checks in every minute is not read minute by minute.
  for (let at = from; at <= to && out.length < MAX_CHECKS_READ; at = out.at(-1) + Math.max(1, apart)) {
    const next = all(sql.exec("SELECT at FROM ws_bot_check_log WHERE bot = ? AND at >= ? AND at <= ? ORDER BY at LIMIT 1", bot, Math.ceil(at), to))[0];
    if (next === undefined) break;
    out.push(Number(next.at));
  }
  return out;
}

/** When `bot` last checked in, at or before `at`, or null. */
export function lastCheckBy(sql, bot, at) {
  prepare(sql);
  const row = all(sql.exec("SELECT at FROM ws_bot_check_log WHERE bot = ? AND at <= ? ORDER BY at DESC LIMIT 1", bot, at))[0];
  return row === undefined ? null : Number(row.at);
}
