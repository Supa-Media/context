/**
 * "Comment for you" items: every comment reaches someone (projects/doc-collaboration, part 1, signed off 2026-12-03).
 * The workspace object's watch of saved notes (`commentTags.js`) decides who a new comment is for
 * (`commentRecipients.js`) and keeps one item here per person (or bot) per comment thread, so replies in one thread
 * update that person's one item instead of piling up.
 *
 * What it keeps: who, the note's id (never its path, so a rename still opens the right note), the thread id, the
 * newest comment's key (`<thread>|<author>|<at>`), who wrote it and when, why it is for them (`answer` | `mention` | `owner` |
 * `following` | `subscribed`), the person it was routed for when a delegate holds it (`via`), and when it was answered.
 * Never the comment's words or the quoted text: a reader's list reads those out of the note, at that reader's own
 * clearance (`commentInbox.js`).
 *
 * - An item is unread until it is answered: its holder replies in the thread, or the thread is resolved. Fetching it
 *   does not read it.
 * - Follow rows: `subscribe` / `unsubscribe` on a whole note (`thread` empty), `mute` on one thread.
 * - People: the handles this object has been told belong to which account (by the gateway, from a signed-in session or
 *   the control plane's answer), so a mention typed in the app can be judged for that person here.
 *
 * `who` is `@handle` for a person, a bare mail name (`grok-bot`) for a bot, and `role:pos-3` for a position a comment
 * asked, whoever holds it (`commentRoles.js`).
 */

import { isRole } from "./commentRoleKeys.js";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";

const { mailJoinName } = areaBots;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_comment_pings (who TEXT NOT NULL, note_id TEXT NOT NULL, thread TEXT NOT NULL, comment_key TEXT NOT NULL, sender TEXT, at INTEGER NOT NULL, reason TEXT NOT NULL, via TEXT, answered_at INTEGER, PRIMARY KEY (who, note_id, thread))",
  "CREATE INDEX IF NOT EXISTS ws_comment_pings_note ON ws_comment_pings (note_id, thread)",
  "CREATE TABLE IF NOT EXISTS ws_comment_follow (who TEXT NOT NULL, note_id TEXT NOT NULL, thread TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (who, note_id, thread))",
  "CREATE TABLE IF NOT EXISTS ws_comment_people (handle TEXT PRIMARY KEY, user_id TEXT NOT NULL, at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS ws_comment_meta (name TEXT PRIMARY KEY, value TEXT NOT NULL)",
];

/** Why an item is for its holder (`answer`: to what they asked), strongest first: a stronger reason replaces a weaker one on the same item. */
export const PING_REASONS = Object.freeze(["answer", "mention", "owner", "following", "subscribed"]);
/** An item kept this long after its newest comment, answered or not; older ones go. */
export const PING_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
/** Items one holder keeps; the oldest go first. */
export const MAX_PINGS_PER_WHO = 200;
/** A delegate's item untouched this long is overdue on its check-in. It is never sent past the delegate. */
export const DELEGATE_OVERDUE_MS = 4 * 60 * 60 * 1000;
export const FOLLOW_MODES = Object.freeze(["subscribe", "unsubscribe", "mute"]);

const NOTE_ID = /^[A-Za-z0-9-]{1,128}$/;
const THREAD = /^[a-z0-9]{4,12}$/;
const HANDLE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const rank = (reason) => {
  const at = PING_REASONS.indexOf(reason);
  return at === -1 ? PING_REASONS.length : at;
};

/** A holder as items are kept: `@handle` lower-cased for a person, a mail name for a bot, `role:pos-3` for a position; null for anything else. */
export function whoKey(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("@")) {
    const handle = trimmed.slice(1).toLowerCase();
    return HANDLE.test(handle) ? `@${handle}` : null;
  }
  if (trimmed === "") return null;
  if (isRole(trimmed.toLowerCase())) return trimmed.toLowerCase();
  const mail = mailJoinName(trimmed);
  return mail === "bot" && trimmed.toLowerCase() !== "bot" ? null : mail;
}

export const isPerson = (who) => typeof who === "string" && who.startsWith("@");

/**
 * @param {any} sql
 * @param {{now?: () => number, onPing?: () => void}} deps `onPing` after each item made or made unread again (the email digest re-arms on it).
 */
export function commentPings(sql, { now = Date.now, onPing = () => {} } = {}) {
  for (const statement of SCHEMA) sql.exec(statement);

  let pinged = 0;
  function prune(who, at) {
    // Everyone's old ones go now and then, never on every ping: it reads the whole table.
    if ((pinged += 1) % 100 === 1) sql.exec("DELETE FROM ws_comment_pings WHERE at < ?", at - PING_KEPT_MS);
    sql.exec("DELETE FROM ws_comment_pings WHERE who = ? AND rowid NOT IN (SELECT rowid FROM ws_comment_pings WHERE who = ? ORDER BY at DESC LIMIT ?)", who, who, MAX_PINGS_PER_WHO);
  }

  return {
    /**
     * One comment for `who`: their item on this thread is made, or updated to this comment and unread again. A weaker
     * reason never replaces a stronger one still unread (a mention stays a mention when a later reply follows it).
     */
    ping({ who, noteId, thread, commentKey, from = null, at = now(), reason, via = null }) {
      const key = whoKey(who);
      if (key === null || !NOTE_ID.test(noteId ?? "") || !THREAD.test(thread ?? "") || typeof commentKey !== "string" || !PING_REASONS.includes(reason)) return false;
      const when = Number.isFinite(at) ? Math.min(at, now()) : now();
      const held = all(sql.exec("SELECT reason, answered_at FROM ws_comment_pings WHERE who = ? AND note_id = ? AND thread = ?", key, noteId, thread))[0] ?? null;
      const keep = held !== null && held.answered_at === null && rank(held.reason) < rank(reason) ? held.reason : reason;
      sql.exec(
        "INSERT INTO ws_comment_pings (who, note_id, thread, comment_key, sender, at, reason, via, answered_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(who, note_id, thread) DO UPDATE SET comment_key = excluded.comment_key, sender = excluded.sender, at = MAX(at, excluded.at), reason = excluded.reason, via = excluded.via, answered_at = NULL",
        key,
        noteId,
        thread,
        commentKey.slice(0, 200),
        typeof from === "string" ? from.slice(0, 80) : null,
        when,
        keep,
        typeof via === "string" && via !== "" ? whoKey(via) : null,
      );
      prune(key, now());
      onPing();
      return true;
    },
    /**
     * `who` wrote this comment: their item on the thread points at it, answered at once, so their own comment is listed
     * for them without being news. A stronger reason they hold there is kept; a new item is `following` (commenting
     * follows the thread). Never re-arms the email digest, and never answers a newer comment that waits there for them.
     */
    own({ who, noteId, thread, commentKey, from = null, at = now() }) {
      const key = whoKey(who);
      if (key === null || !NOTE_ID.test(noteId ?? "") || !THREAD.test(thread ?? "") || typeof commentKey !== "string") return false;
      const when = Number.isFinite(at) ? Math.min(at, now()) : now();
      sql.exec(
        "INSERT INTO ws_comment_pings (who, note_id, thread, comment_key, sender, at, reason, via, answered_at) VALUES (?, ?, ?, ?, ?, ?, 'following', NULL, ?) ON CONFLICT(who, note_id, thread) DO UPDATE SET comment_key = CASE WHEN excluded.at >= at THEN excluded.comment_key ELSE comment_key END, sender = CASE WHEN excluded.at >= at THEN excluded.sender ELSE sender END, answered_at = CASE WHEN excluded.at >= at THEN MAX(COALESCE(answered_at, 0), excluded.answered_at) ELSE answered_at END, at = MAX(at, excluded.at)",
        key,
        noteId,
        thread,
        commentKey.slice(0, 200),
        typeof from === "string" ? from.slice(0, 80) : null,
        when,
        when,
      );
      prune(key, now());
      return true;
    },
    /** `who` answered in this thread at `at` (replied, resolved, or closed it): their item there is answered. */
    answer(who, noteId, thread, at = now()) {
      const key = whoKey(who);
      if (key === null || typeof noteId !== "string") return 0;
      const before = all(sql.exec("SELECT COUNT(*) AS n FROM ws_comment_pings WHERE who = ? AND note_id = ? AND (? IS NULL OR thread = ?) AND answered_at IS NULL AND at <= ?", key, noteId, thread ?? null, thread ?? null, at))[0]?.n ?? 0;
      sql.exec("UPDATE ws_comment_pings SET answered_at = ? WHERE who = ? AND note_id = ? AND (? IS NULL OR thread = ?) AND answered_at IS NULL AND at <= ?", at, key, noteId, thread ?? null, thread ?? null, at);
      return Number(before);
    },
    /** The thread was resolved at `at`: every item on it from before then is answered. */
    resolved(noteId, thread, at = now()) {
      sql.exec("UPDATE ws_comment_pings SET answered_at = ? WHERE note_id = ? AND thread = ? AND answered_at IS NULL AND at <= ?", at, noteId, thread, at);
    },
    /** Whoever holds an item on this thread now (answered or not): replies there keep them told. */
    holders(noteId, thread) {
      return all(sql.exec("SELECT who FROM ws_comment_pings WHERE note_id = ? AND thread = ?", noteId, thread)).map((row) => row.who);
    },
    /** `who`'s items, newest first: `[{noteId, thread, commentKey, from, at, reason, via, answeredAt}]`. */
    itemsOf(whos) {
      const keys = [...new Set((Array.isArray(whos) ? whos : [whos]).map(whoKey).filter((key) => key !== null))];
      const items = [];
      for (const key of keys) {
        for (const row of all(sql.exec("SELECT * FROM ws_comment_pings WHERE who = ? AND at >= ? ORDER BY at DESC", key, now() - PING_KEPT_MS))) {
          items.push({ who: row.who, noteId: row.note_id, thread: row.thread, commentKey: row.comment_key, from: row.sender ?? null, at: Number(row.at), reason: row.reason, via: row.via ?? null, answeredAt: row.answered_at === null ? null : Number(row.answered_at) });
        }
      }
      return items.sort((a, b) => b.at - a.at);
    },
    /** An item whose note is gone, dropped. */
    drop(who, noteId) {
      sql.exec("DELETE FROM ws_comment_pings WHERE who = ? AND note_id = ?", whoKey(who), noteId);
    },
    /** Subscribe to a note, unsubscribe from it, or mute one thread of it; `{mode: null}` clears what `who` set there. */
    follow(who, noteId, { thread = "", mode }) {
      const key = whoKey(who);
      if (key === null || !NOTE_ID.test(noteId ?? "")) return false;
      const where = mode === "mute" || (mode === null && thread !== "") ? thread : "";
      if (mode === "mute" && !THREAD.test(where)) return false;
      if (mode === null) {
        sql.exec("DELETE FROM ws_comment_follow WHERE who = ? AND note_id = ? AND thread = ?", key, noteId, where);
        return true;
      }
      if (!FOLLOW_MODES.includes(mode)) return false;
      sql.exec("INSERT INTO ws_comment_follow (who, note_id, thread, mode, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(who, note_id, thread) DO UPDATE SET mode = excluded.mode, at = excluded.at", key, noteId, where, mode, now());
      // Muting or leaving answers what waits there: an item with Mute or Unsubscribe is done with.
      if (mode === "mute") sql.exec("UPDATE ws_comment_pings SET answered_at = ? WHERE who = ? AND note_id = ? AND thread = ? AND answered_at IS NULL", now(), key, noteId, where);
      if (mode === "unsubscribe") sql.exec("UPDATE ws_comment_pings SET answered_at = ? WHERE who = ? AND note_id = ? AND reason NOT IN ('mention', 'answer') AND answered_at IS NULL", now(), key, noteId);
      return true;
    },
    /** The follow rows of one note: `{subscribed: Set, unsubscribed: Set, muted: Set<"who|thread">}`. */
    followsOf(noteId) {
      const subscribed = new Set();
      const unsubscribed = new Set();
      const muted = new Set();
      for (const row of all(sql.exec("SELECT who, thread, mode FROM ws_comment_follow WHERE note_id = ?", noteId))) {
        if (row.mode === "subscribe") subscribed.add(row.who);
        else if (row.mode === "unsubscribe") unsubscribed.add(row.who);
        else if (row.mode === "mute") muted.add(`${row.who}|${row.thread}`);
      }
      return { subscribed, unsubscribed, muted };
    },
    /** `who`'s own follow rows: `[{noteId, thread, mode}]`. */
    followsBy(who) {
      return all(sql.exec("SELECT note_id, thread, mode FROM ws_comment_follow WHERE who = ?", whoKey(who))).map((row) => ({ noteId: row.note_id, thread: row.thread, mode: row.mode }));
    },
    /** A handle this object was told is an account's (`@ada` → user id); the newest telling wins. */
    learn(handle, userId) {
      const key = whoKey(handle);
      if (key === null || !isPerson(key) || typeof userId !== "string" || !USER_ID.test(userId)) return false;
      sql.exec("INSERT INTO ws_comment_people (handle, user_id, at) VALUES (?, ?, ?) ON CONFLICT(handle) DO UPDATE SET user_id = excluded.user_id, at = excluded.at", key.slice(1), userId, now());
      return true;
    },
    /** The account a handle was told to be, or null. */
    userOf(handle) {
      const key = whoKey(handle);
      if (key === null || !isPerson(key)) return null;
      return all(sql.exec("SELECT user_id FROM ws_comment_people WHERE handle = ?", key.slice(1)))[0]?.user_id ?? null;
    },
    /** The handles told for an account (a renamed person keeps their older ones). */
    handlesOf(userId) {
      return all(sql.exec("SELECT handle FROM ws_comment_people WHERE user_id = ?", userId)).map((row) => `@${row.handle}`);
    },
    getMeta(name) {
      return all(sql.exec("SELECT value FROM ws_comment_meta WHERE name = ?", name))[0]?.value ?? null;
    },
    setMeta(name, value) {
      sql.exec("INSERT INTO ws_comment_meta (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value", name, String(value));
    },
  };
}
