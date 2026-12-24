/**
 * How far each person has read each mail thread (SUPA-292): `ws_mail_seen`, one row per person per thread, so read and
 * unread follow the person from one device to the next. Before, each browser kept its own.
 *
 * - A row is keyed by the person's account id, which the gateway takes from the session and never from the request.
 *   Every query names one person, so one person's marks never answer for another.
 * - A mark only moves forward, and never past now: a late or repeated request changes nothing.
 * - A row whose thread is `''` means "everything up to here", so opening Agent Mail for the first time does not show
 *   years of mail as unread.
 *
 * Bots keep their own read marks (`../mailReads.js`, `../botInbox.js`); nothing here is theirs.
 */

import { MAIL_ROW_TABLES, SEEN_ALL } from "./schema.js";

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const isPerson = (who) => typeof who === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(who);

/**
 * `<noteId>:t_8f2a` as its note and its thread, or null. An archived thread whose short id a newer one has taken carries
 * its opener's time in milliseconds after a `~` (`writer.js` `standAside`), answered as `openedAt`.
 */
export function threadKeyOf(thread) {
  const match = typeof thread === "string" ? /^([A-Za-z0-9-]{1,128}):(t_[a-z0-9]{3,16})(?:~([1-9]\d{0,14}))?$/.exec(thread) : null;
  return match === null ? null : { noteId: match[1], id: match[2], openedAt: match[3] === undefined ? null : Number(match[3]) };
}

export function mailSeen(sql, { now = () => Date.now() } = {}) {
  const heldAt = (who, thread) => {
    const row = all(sql.exec(`SELECT seen_at FROM ${MAIL_ROW_TABLES.seen} WHERE who = ? AND thread = ?`, who, thread))[0];
    return row === undefined ? 0 : Number(row.seen_at);
  };
  return {
    /** Moves `who`'s mark on `thread` to `at` (milliseconds). Returns whether it moved. */
    mark(who, thread, at) {
      if (!isPerson(who) || typeof thread !== "string" || !Number.isSafeInteger(at) || at <= 0) return false;
      const seen = Math.min(at, now());
      if (seen <= Math.max(heldAt(who, thread), heldAt(who, SEEN_ALL))) return false;
      sql.exec(
        `INSERT INTO ${MAIL_ROW_TABLES.seen} (who, thread, seen_at) VALUES (?, ?, ?) ON CONFLICT (who, thread) DO UPDATE SET seen_at = excluded.seen_at`,
        who, thread, seen,
      );
      // A mark on everything covers the older marks beneath it.
      if (thread === SEEN_ALL) sql.exec(`DELETE FROM ${MAIL_ROW_TABLES.seen} WHERE who = ? AND thread <> '' AND seen_at <= ?`, who, seen);
      return true;
    },

    /** When `who` last read `thread`, in milliseconds, or 0. */
    at(who, thread) {
      return isPerson(who) ? Math.max(heldAt(who, thread), heldAt(who, SEEN_ALL)) : 0;
    },
  };
}

/**
 * `ws.mailrows.seen {thread, at}`: `{served: true, ok: true, chat, at}`, or `{served: true, ok: false}` for a thread that
 * is missing or that this reader may not see, alike. `thread: "all"` marks everything. Whose mark it is comes from the
 * judged fields the gateway filled in from the session.
 */
export function serveMailSeen(store, fields, judge) {
  const refused = { served: true, ok: false };
  const { thread, at, userId: who, audience } = fields;
  if (audience !== "member" || !isPerson(who) || !Number.isSafeInteger(at) || at <= 0 || (judge?.clearance ?? null) === null) return refused;
  const seen = mailSeen(store.sql);
  if (thread === "all") {
    seen.mark(who, SEEN_ALL, at);
    return { served: true, ok: true, chat: null, at: seen.at(who, SEEN_ALL) };
  }
  // The list of what others closed for them (`closedAsks.js`): a mark of the person's own, on no thread.
  if (thread === "closed") {
    seen.mark(who, thread, at);
    return { served: true, ok: true, chat: null, at: seen.at(who, thread) };
  }
  const key = threadKeyOf(thread);
  if (key === null || !store.mailRows.visible(judge).sees(key.noteId)) return refused;
  const held = all(store.sql.exec(`SELECT chat FROM ${MAIL_ROW_TABLES.threads} WHERE id = ?`, thread))[0];
  if (held === undefined) return refused;
  const moved = seen.mark(who, thread, at);
  const now = seen.at(who, thread);
  if (moved) store.mailRows.changes.changed({ note_id: key.noteId, chat: held.chat, threads: [thread], at: now, what: "seen", person: who });
  return { served: true, ok: true, chat: held.chat, at: now };
}
