/**
 * Asks a person put off (Dev, 2026-12-24: "remind me later is good"): `ws_mail_later`, one row per person per ask, with
 * when it comes back. Until then the page lists it under Later and counts it nowhere; from then on it is back under what
 * waits on them, with nothing to run: a row whose time has passed simply says nothing.
 *
 * - A row is keyed by the person's account id, which the gateway takes from the session and never from the request.
 * - It changes nothing for anybody else. The ask is still open and still theirs, whoever asked is not told, and an
 *   agent's list (`asks/list.js`) has it as before, so nobody reads a put-off ask as settled.
 * - A whole mail thread can be put aside too, whoever it waits on (Dev2, 2026-12-30): a row as `thread-<thread>`, until a
 *   time, or `ARCHIVED` for until somebody writes. Anything written in the thread since ends it. An archived one is listed
 *   with the done ones and an ask in it still waits on them in Needs you; one whose time came is unread until they read it.
 * - Only an ask that waits on them now can be put off. One asked again since is not covered by the old row.
 */

import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all } from "./walk.js";

/** The longest an ask is put off for. */
export const LATER_MOST_MS = 366 * 86_400_000;
/** The `until` of a thread archived: no time, only the next message. The latest a Date holds. */
export const ARCHIVED = 8.64e15;
/** What starts the `ask` of a row that is a whole thread's. No ask's id starts so (`asks.js` `askId`). */
const THREAD = "thread-";
const WHOLE = "ask >= 'thread-' AND ask < 'thread.'";
/** The most asks one call puts off. */
export const LATER_ASKS = 50;

/** What `person` put off and is not back yet, by ask: `{ until, at }`. */
export function putOff(sql, person, now) {
  if (person === null) return new Map();
  return new Map(all(sql.exec(`SELECT ask, until, at FROM ${T.later} WHERE who = ? AND until > ? AND NOT (${WHOLE})`, person, now)).map((row) => [row.ask, { until: row.until, at: row.at }]));
}

/**
 * The threads whose ask `person` put off, so a chat's row stops saying it is their turn too. One asked again since is
 * their turn, as in the list (`apart` in `asks.js`).
 */
function offThreads(sql, person, now) {
  const threads = [];
  for (const [ask, { at, until }] of putOff(sql, person, now)) {
    const row = ask.startsWith("wait-")
      ? all(sql.exec(`SELECT id, coalesce(since, last_at) AS at FROM ${T.threads} WHERE id = ?`, ask.slice(5)))[0]
      : all(sql.exec("SELECT note_id || ':' || thread AS id, opened_at AS at FROM ws_obligations WHERE rowid = ? AND source = 'mail'", Number(ask.slice(3))))[0];
    if (row !== undefined && row.at <= at) threads.push({ id: row.id, until, ask });
  }
  return threads;
}

const isAsk = (ask) => typeof ask === "string" && ask !== "" && ask.length <= 256;

/**
 * The threads `person` put aside, by id, each with its row and `until`: `archived`, or `due` where its time has come and
 * they have not read it since. One ended for everybody, or written in since, is not in it.
 */
export function asideThreads(sql, person, now) {
  const found = new Map();
  if (person === null) return found;
  const whole = all(sql.exec(
    `SELECT l.until AS aside_until, t.* FROM ${T.later} l CROSS JOIN ${T.threads} t ON t.id = substr(l.ask, ${THREAD.length + 1})
      WHERE l.who = ? AND l.ask >= 'thread-' AND l.ask < 'thread.' AND t.last_at <= l.at AND t.state != 'closed'`,
    person,
  ));
  for (const { aside_until: until, ...row } of whole) found.set(row.id, { row, until, archived: until === ARCHIVED, due: until <= now });
  for (const { id, until } of offThreads(sql, person, now)) {
    if (found.has(id)) continue;
    const row = all(sql.exec(`SELECT * FROM ${T.threads} WHERE id = ? AND state != 'closed'`, id))[0];
    if (row !== undefined) found.set(id, { row, until, archived: false, due: false });
  }
  return found;
}

const isUntil = (until, now) => until === null || (Number.isSafeInteger(until) && until > now && until <= now + LATER_MOST_MS);

/** Whether a call names whole threads to put aside, to archive (`until` "reply") or to bring back (null). */
export const isAside = ({ threads, until }, now) =>
  Array.isArray(threads) && threads.length > 0 && threads.length <= LATER_ASKS && threads.every(isAsk) && (until === "reply" || isUntil(until, now));

/** Puts these threads aside, or brings them back, in place of whatever was said of them or their asks before. */
export function setAside(sql, person, threads, until, now) {
  const meant = new Set(threads);
  const asks = offThreads(sql, person, now).filter(({ id }) => meant.has(id)).map(({ ask }) => ask);
  // One written in or ended since says nothing any more, so it goes with the next act.
  sql.exec(
    `DELETE FROM ${T.later} WHERE who = ? AND (ask IN (SELECT value FROM json_each(?))
       OR (${WHOLE} AND EXISTS (SELECT 1 FROM ${T.threads} t WHERE t.id = substr(ask, ${THREAD.length + 1}) AND (t.last_at > at OR t.state = 'closed'))))`,
    person, JSON.stringify([...asks, ...[...meant].map((id) => THREAD + id)]),
  );
  if (until === null) return;
  for (const id of meant) sql.exec(`INSERT INTO ${T.later} (who, ask, until, at) VALUES (?, ?, ?, ?)`, person, THREAD + id, until === "reply" ? ARCHIVED : until, now);
}

/** Read since it came back, so it says nothing more: one thread, or with null every one. Answers whether there was any. */
export function heardBack(sql, person, thread, now) {
  const due = `who = ? AND ${WHOLE} AND until <= ? AND (? IS NULL OR ask = ?)`;
  const binds = [person, now, thread, thread === null ? null : THREAD + thread];
  if (all(sql.exec(`SELECT 1 FROM ${T.later} WHERE ${due} LIMIT 1`, ...binds)).length === 0) return false;
  sql.exec(`DELETE FROM ${T.later} WHERE ${due}`, ...binds);
  return true;
}

/** Whether a call names asks to put off, or (`until` null) to bring back. */
export const isLater = ({ asks, until }, now) =>
  Array.isArray(asks) && asks.length > 0 && asks.length <= LATER_ASKS && asks.every(isAsk) && isUntil(until, now);

/** Puts these off until then, or brings them back. */
export function setLater(sql, person, asks, until, now) {
  // What came back is no use to anyone: the rows a person's own acts leave are cleared by the next one.
  sql.exec(`DELETE FROM ${T.later} WHERE who = ? AND ((until <= ? AND NOT (${WHOLE})) OR ask IN (SELECT value FROM json_each(?)))`, person, now, JSON.stringify(asks));
  if (until === null) return;
  for (const ask of new Set(asks)) sql.exec(`INSERT INTO ${T.later} (who, ask, until, at) VALUES (?, ?, ?, ?)`, person, ask, until, now);
}
