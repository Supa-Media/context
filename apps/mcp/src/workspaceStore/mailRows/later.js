/**
 * Asks a person put off (Dev, 2026-12-24: "remind me later is good"): `ws_mail_later`, one row per person per ask, with
 * when it comes back. Until then the page lists it under Later and counts it nowhere; from then on it is back under what
 * waits on them, with nothing to run: a row whose time has passed simply says nothing.
 *
 * - A row is keyed by the person's account id, which the gateway takes from the session and never from the request.
 * - It changes nothing for anybody else. The ask is still open and still theirs, whoever asked is not told, and an
 *   agent's list (`asks/list.js`) has it as before, so nobody reads a put-off ask as settled.
 * - Only an ask that waits on them now can be put off. One asked again since is not covered by the old row.
 */

import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all } from "./walk.js";

/** The longest an ask is put off for. */
export const LATER_MOST_MS = 366 * 86_400_000;
/** The most asks one call puts off. */
export const LATER_ASKS = 50;

/** What `person` put off and is not back yet, by ask: `{ until, at }`. */
export function putOff(sql, person, now) {
  if (person === null) return new Map();
  return new Map(all(sql.exec(`SELECT ask, until, at FROM ${T.later} WHERE who = ? AND until > ?`, person, now)).map((row) => [row.ask, { until: row.until, at: row.at }]));
}

/**
 * The threads whose ask `person` put off, so a chat's row stops saying it is their turn too. One asked again since is
 * their turn, as in the list (`apart` in `asks.js`).
 */
export function offThreads(sql, person, now) {
  const threads = [];
  for (const [ask, { at }] of putOff(sql, person, now)) {
    const row = ask.startsWith("wait-")
      ? all(sql.exec(`SELECT id, coalesce(since, last_at) AS at FROM ${T.threads} WHERE id = ?`, ask.slice(5)))[0]
      : all(sql.exec("SELECT note_id || ':' || thread AS id, opened_at AS at FROM ws_obligations WHERE rowid = ? AND source = 'mail'", Number(ask.slice(3))))[0];
    if (row !== undefined && row.at <= at) threads.push(row.id);
  }
  return threads;
}

const isAsk = (ask) => typeof ask === "string" && ask !== "" && ask.length <= 256;

/** Whether a call names asks to put off, or (`until` null) to bring back. */
export const isLater = ({ asks, until }, now) =>
  Array.isArray(asks) && asks.length > 0 && asks.length <= LATER_ASKS && asks.every(isAsk) && (until === null || (Number.isSafeInteger(until) && until > now && until <= now + LATER_MOST_MS));

/** Puts these off until then, or brings them back. */
export function setLater(sql, person, asks, until, now) {
  // What came back is no use to anyone: the rows a person's own acts leave are cleared by the next one.
  sql.exec(`DELETE FROM ${T.later} WHERE who = ? AND (until <= ? OR ask IN (SELECT value FROM json_each(?)))`, person, now, JSON.stringify(asks));
  if (until === null) return;
  for (const ask of new Set(asks)) sql.exec(`INSERT INTO ${T.later} (who, ask, until, at) VALUES (?, ?, ?, ?)`, person, ask, until, now);
}
