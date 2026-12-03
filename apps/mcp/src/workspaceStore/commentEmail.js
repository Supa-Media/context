/**
 * The comment email digest's state and its clock (projects/doc-collaboration, part 1d), kept in the workspace object
 * beside the items it mails (`commentPings.js`). Off for everyone until a person turns it on for themselves, through
 * `write { action: "comment", comment_action: "email" }` or the app's `/files/comments` (`serveComments.js`).
 *
 * The rules, each one a test in `commentEmail.test.mjs`:
 *
 *   - **Opt-in, per person, per workspace.** No row, or a row turned off, sends nothing.
 *   - **At most one email per `EMAIL_GAP_MS`** (4 hours), plus one end-of-day roundup at `ROUNDUP_MINUTE` local time.
 *   - **Quiet hours**: nothing from `QUIET_FROM` (9 PM) to `QUIET_UNTIL` (8 AM) in the person's time zone; what
 *     arrives then waits for the morning.
 *   - **Only unread items, and never one already read or already mailed.** An item read in the app (`read`) or
 *     answered there is left out; an item mailed once is not mailed again by the 4-hourly email (the roundup recalls
 *     the day's items still unread, once).
 *
 * What is kept: who opted in (by account), their time zone, when they were last mailed and which day's roundup went,
 * and per item the comment time read and mailed up to. Never an address, never a comment's words.
 */

/** Never closer than this between two emails to one person, except the roundup. */
export const EMAIL_GAP_MS = 4 * 60 * 60 * 1000;
/** A new item waits this long before it is mailed, so a burst of replies goes in one email. */
export const EMAIL_SETTLE_MS = 10 * 60 * 1000;
/** After a send the control plane did not take, the next try. */
export const EMAIL_RETRY_MS = 30 * 60 * 1000;
/** Quiet hours, as minutes of the local day: from 9 PM, until 8 AM. */
export const QUIET_FROM = 21 * 60;
export const QUIET_UNTIL = 8 * 60;
/** The end-of-day roundup, as a minute of the local day: 8:30 PM, before quiet hours begin. */
export const ROUNDUP_MINUTE = 20 * 60 + 30;
/** The zone used until a person's own is known: the routines' default (`apps/convex/functions/lib/routines/model.ts`). */
export const DEFAULT_ZONE = "America/New_York";
/** People one workspace mails at most. */
export const MAX_SUBSCRIBERS = 200;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_comment_email (user_id TEXT PRIMARY KEY, enabled INTEGER NOT NULL, tz TEXT, last_sent INTEGER, roundup_day TEXT, retry_at INTEGER, at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ws_comment_marks (who TEXT NOT NULL, note_id TEXT NOT NULL, thread TEXT NOT NULL, read_to INTEGER, mailed_to INTEGER, PRIMARY KEY (who, note_id, thread))",
];

const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** A zone this runtime knows, or null. */
export function zoneOrNull(zone) {
  if (typeof zone !== "string" || zone.length > 64 || !/^[A-Za-z0-9_+\-/]+$/.test(zone)) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return null;
  }
}

/** `{day: "YYYY-MM-DD", minute}` of `at` in `zone`. */
export function localTime(at, zone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: zoneOrNull(zone) ?? DEFAULT_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date(at))
      .map((part) => [part.type, part.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

export const isQuiet = (minute) => minute >= QUIET_FROM || minute < QUIET_UNTIL;

/** The next time at or after `at` whose local minute is `target` (to the minute; a DST day may be an hour off). */
function nextLocal(at, zone, target) {
  const { minute } = localTime(at, zone);
  const ahead = (target - minute + 1440) % 1440;
  return at - (at % 60_000) + ahead * 60_000;
}

/** The first time at or after `at` outside quiet hours. */
export function outsideQuiet(at, zone) {
  return isQuiet(localTime(at, zone).minute) ? nextLocal(at, zone, QUIET_UNTIL) : at;
}

/**
 * What to do for one person now. `person`: their row. `unread`: their unread items, each `{at, mailed}` (`mailed` when
 * it went in an email already). → `{send: null | "digest" | "roundup", wake: ms | null}`; `send` names which email,
 * and `wake` when to look again when nothing goes now.
 */
export function emailDue(person, unread, now) {
  if (!person?.enabled) return { send: null, wake: null };
  const zone = person.tz ?? DEFAULT_ZONE;
  const here = localTime(now, zone);
  const fresh = unread.filter((item) => !item.mailed);
  const today = unread.filter((item) => localTime(item.at, zone).day === here.day);
  const roundupOwed = person.roundup_day !== here.day && today.length > 0;
  if (person.retry_at != null && person.retry_at > now) return { send: null, wake: person.retry_at };
  if (isQuiet(here.minute)) return { send: null, wake: fresh.length > 0 ? nextLocal(now, zone, QUIET_UNTIL) : null };
  if (roundupOwed && here.minute >= ROUNDUP_MINUTE) return { send: "roundup", wake: null };
  if (fresh.length === 0) return { send: null, wake: roundupOwed ? nextLocal(now, zone, ROUNDUP_MINUTE) : null };
  const settled = Math.max(...fresh.map((item) => item.at)) + EMAIL_SETTLE_MS;
  const open = Math.max(settled, person.last_sent == null ? 0 : person.last_sent + EMAIL_GAP_MS);
  if (open <= now) return { send: "digest", wake: null };
  const candidates = [outsideQuiet(open, zone)];
  if (roundupOwed) candidates.push(nextLocal(now, zone, ROUNDUP_MINUTE));
  return { send: null, wake: Math.min(...candidates) };
}

/**
 * The tables: who opted in, and how far each item was read and mailed.
 *
 * @param {any} sql
 */
export function commentEmailRows(sql, { now = Date.now } = {}) {
  for (const statement of SCHEMA) sql.exec(statement);
  const person = (userId) => all(sql.exec("SELECT * FROM ws_comment_email WHERE user_id = ?", userId))[0] ?? null;
  const mark = (column, who, noteId, thread, at) =>
    sql.exec(
      `INSERT INTO ws_comment_marks (who, note_id, thread, ${column}) VALUES (?, ?, ?, ?) ON CONFLICT(who, note_id, thread) DO UPDATE SET ${column} = MAX(COALESCE(${column}, 0), excluded.${column})`,
      who,
      noteId,
      thread,
      at,
    );
  return {
    person,
    /** Turn the digest on or off for an account; a zone given is kept, one not given leaves the kept one. */
    set(userId, { enabled, timeZone }) {
      if (typeof userId !== "string" || !USER_ID.test(userId)) return null;
      const zone = timeZone === undefined ? undefined : zoneOrNull(timeZone);
      if (timeZone !== undefined && zone === null) return null;
      const held = person(userId);
      if (held === null && !enabled) return { enabled: false, timeZone: null };
      if (held === null && all(sql.exec("SELECT COUNT(*) AS n FROM ws_comment_email"))[0].n >= MAX_SUBSCRIBERS) return null;
      sql.exec(
        "INSERT INTO ws_comment_email (user_id, enabled, tz, at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, tz = COALESCE(excluded.tz, tz), retry_at = NULL, at = excluded.at",
        userId,
        enabled ? 1 : 0,
        zone ?? null,
        now(),
      );
      const after = person(userId);
      return { enabled: after.enabled === 1, timeZone: after.tz ?? null };
    },
    /** A zone learned from the person's account, kept when they have not set one here. */
    learnZone(userId, timeZone) {
      const zone = zoneOrNull(timeZone);
      if (zone !== null) sql.exec("UPDATE ws_comment_email SET tz = ? WHERE user_id = ? AND tz IS NULL", zone, userId);
    },
    /** Everyone with the digest on: `[{user_id, enabled, tz, last_sent, roundup_day, retry_at}]`. */
    subscribers() {
      return all(sql.exec("SELECT * FROM ws_comment_email WHERE enabled = 1 LIMIT ?", MAX_SUBSCRIBERS)).map((row) => ({ ...row, enabled: true }));
    },
    sent(userId, { roundupDay = null } = {}) {
      sql.exec("UPDATE ws_comment_email SET last_sent = ?, retry_at = NULL, roundup_day = COALESCE(?, roundup_day) WHERE user_id = ?", now(), roundupDay, userId);
    },
    failed(userId) {
      sql.exec("UPDATE ws_comment_email SET retry_at = ? WHERE user_id = ?", now() + EMAIL_RETRY_MS, userId);
    },
    /** `who` read this item in the app, up to its comment at `at`. */
    read(who, noteId, thread, at) {
      mark("read_to", who, noteId, thread, at);
    },
    mailed(who, noteId, thread, at) {
      mark("mailed_to", who, noteId, thread, at);
    },
    /** `{readTo, mailedTo}` for one item (0 when never). */
    marksOf(who, noteId, thread) {
      const row = all(sql.exec("SELECT read_to, mailed_to FROM ws_comment_marks WHERE who = ? AND note_id = ? AND thread = ?", who, noteId, thread))[0];
      return { readTo: Number(row?.read_to ?? 0), mailedTo: Number(row?.mailed_to ?? 0) };
    },
  };
}
