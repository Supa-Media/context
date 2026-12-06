/**
 * What is waiting for each bot, and when each last checked (`docs/decisions/app-and-console/area-routines.md`, decided
 * by the owner, 2026-11-27: "design it in a lightweight way where the MCP can just return whether it has anything new
 * in its inbox or not, that way the loops don't burn a lot of tokens ... as long as the agent is pinging every 5
 * minutes it can be in good standing").
 *
 * Every routine sent to a bot, every mail line told to it and every comment that tags it (`areaRoutines.js` `send`,
 * `botMail.js`, `commentTags.js`) is kept here as one row per bot and note, whether or not a webhook took it, so a bot
 * with no webhook finds it with one cheap call (`orient { for, check: true }`). Only what is owed an answer is kept:
 * a routine, a comment that tags the bot, or a mail line sent to that one bot by name (`isOwedAsk`, the one rule every
 * count reads). A note to everyone, an ack, a close and a line in a helper's own note are not asks. The bot's own line
 * in that note clears it; a close line in its thread, by the bot or anyone, drops it; a routine is also cleared where
 * it is marked answered. Rows older than two weeks go, and a bot keeps at most `MAX_PER_BOT`.
 *
 * Each add, read, answer and close is also appended to the bots' event log (`botEvents.js`), which keeps the history
 * this queue drops. `read_at` is the bot's own first read of an item's note since its newest line arrived: an item
 * with none, or an older one, is unread.
 *
 * What it keeps: note ids, paths, areas, who wrote and when. Never a message's words.
 */

import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import { botEvents } from "./botEvents.js";
import { helperOfNote } from "./botMail.js";

const { mailJoinName } = areaBots;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_bot_inbox (bot TEXT NOT NULL, note_key TEXT NOT NULL, note_id TEXT, note TEXT NOT NULL, kind TEXT NOT NULL, area TEXT, sender TEXT, at INTEGER NOT NULL, PRIMARY KEY (bot, note_key))",
  "CREATE TABLE IF NOT EXISTS ws_bot_checks (bot TEXT PRIMARY KEY, at INTEGER NOT NULL)",
];
/** A pending item older than this is dropped: a bot that never checked in two weeks is not working that queue. */
export const BOT_INBOX_KEPT_MS = 14 * 24 * 60 * 60 * 1000;
/** Items one bot keeps; the oldest go first. */
export const MAX_PER_BOT = 50;
/** Bots whose last check-in is kept; anyone who may read can check in under a name, so the oldest go first. */
export const MAX_CHECKS = 200;
export const BOT_INBOX_KINDS = Object.freeze(["mail", "routine", "comment"]);

/**
 * Whether an inbox row is owed an answer by its bot, the one rule every count reads (counts, check, the scorecard's
 * waiting and open; Seyi, 2026-12-04): a routine, a comment that tagged the bot, or a mail line sent to that one bot
 * by name. A note to everyone, an ack, a close and a line in a helper's own note are not asks. A row kept before
 * `addressed` was (null) falls back to its `ask` flag.
 */
export function isOwedAsk(row) {
  if (row === null || typeof row !== "object") return false;
  if (row.kind === "routine" || row.kind === "comment") return true;
  if (row.kind !== "mail") return false;
  if (helperOfNote(row.note) !== null) return false;
  if (row.addressed === "one") return true;
  if (row.addressed === null || row.addressed === undefined) return Number(row.ask ?? 0) === 1;
  return false;
}

/** `ask`: 1 when a line waiting there asked for an answer (`[ask]`), kept until the bot answers in that note. */
function addAskColumn(sql) {
  const columns = all(sql.exec("SELECT name FROM pragma_table_info('ws_bot_inbox')")).map((column) => column.name);
  if (!columns.includes("ask")) sql.exec("ALTER TABLE ws_bot_inbox ADD COLUMN ask INTEGER NOT NULL DEFAULT 0");
  if (!columns.includes("read_at")) sql.exec("ALTER TABLE ws_bot_inbox ADD COLUMN read_at INTEGER");
  // The comment thread a `comment` item is about, the newest one that tagged the bot in its note (`commentTags.js`).
  if (!columns.includes("thread")) sql.exec("ALTER TABLE ws_bot_inbox ADD COLUMN thread TEXT");
  // Whom a mail line went to: `one` (a named bot) or `everyone`; null for rows kept before this column.
  if (!columns.includes("addressed")) {
    sql.exec("ALTER TABLE ws_bot_inbox ADD COLUMN addressed TEXT");
    backfillAddressed(sql);
  }
}

/**
 * The one-time migration of a queue kept before `addressed`: each mail row takes `one` when its note ever had a line to
 * that bot, else `everyone` when it had one to everyone (from the event log, which must exist), else stays null. Then
 * every row `isOwedAsk` no longer counts is pruned, so the queue holds only what is owed.
 */
function backfillAddressed(sql) {
  sql.exec(
    "UPDATE ws_bot_inbox SET addressed = CASE " +
      "WHEN EXISTS (SELECT 1 FROM ws_bot_events e WHERE e.bot = ws_bot_inbox.bot AND e.note_key = ws_bot_inbox.note_key AND e.event = 'asked' AND e.addressed = 'one' AND e.at <= ws_bot_inbox.at) THEN 'one' " +
      "WHEN EXISTS (SELECT 1 FROM ws_bot_events e WHERE e.bot = ws_bot_inbox.bot AND e.note_key = ws_bot_inbox.note_key AND e.event = 'asked' AND e.addressed = 'everyone') THEN 'everyone' " +
      "ELSE NULL END " +
      "WHERE kind = 'mail'",
  );
  for (const row of all(sql.exec("SELECT * FROM ws_bot_inbox"))) {
    if (!isOwedAsk(row)) sql.exec("DELETE FROM ws_bot_inbox WHERE bot = ? AND note_key = ?", row.bot, row.note_key);
  }
}

/** Whether an item is unread: its bot has not read its note since its newest line. */
const unread = (row) => row.read_at === null || row.read_at === undefined || Number(row.read_at) < Number(row.at);

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const keyOf = (noteId, note) => (typeof noteId === "string" && noteId !== "" ? noteId : `path:${note}`);

/**
 * `{add, clear, closeAsk, closeThread, close, read, clearRoutines, check, seen, lastCheck, checks, counts, events}` over
 * the object's SQL. `rows.byNoteId` gives a note's path now, so an item follows its note through a move, and one whose
 * note is gone is dropped.
 *
 * @param {any} sql
 * @param {{rows?: any, now?: () => number}} deps
 */
export function botInbox(sql, { rows = null, now = Date.now } = {}) {
  for (const statement of SCHEMA) sql.exec(statement);
  const events = botEvents(sql, { now });
  addAskColumn(sql);

  /** The items `bot` has waiting in one note at or before `at`, before they are cleared: what the log records. */
  const waitingIn = (bot, key, at = Infinity) => all(sql.exec("SELECT * FROM ws_bot_inbox WHERE bot = ? AND note_key = ?", bot, key)).filter((row) => Number(row.at) <= at);

  function prune(bot, at) {
    sql.exec("DELETE FROM ws_bot_inbox WHERE at < ?", at - BOT_INBOX_KEPT_MS);
    sql.exec("DELETE FROM ws_bot_inbox WHERE bot = ? AND rowid NOT IN (SELECT rowid FROM ws_bot_inbox WHERE bot = ? ORDER BY at DESC LIMIT ?)", bot, bot, MAX_PER_BOT);
  }

  /** The item's path now, or null when its note is gone. */
  function pathOf(row) {
    if (rows === null || typeof rows.byNoteId !== "function" || typeof row.note_id !== "string" || row.note_id === "") return row.note;
    return rows.byNoteId(row.note_id)?.path ?? null;
  }

  return {
    /**
     * One item for `bot`: the note's row is kept once, with its newest time and sender. Only what is owed an answer
     * (`isOwedAsk`) is kept; every line is still logged as asked, since the scorecard counts the notes too.
     */
    add({ bot, noteId = null, note, kind, area = null, from = null, at = now(), ask = false, addressed = null, thread = null }) {
      if (typeof bot !== "string" || bot === "" || typeof note !== "string" || note === "" || !BOT_INBOX_KINDS.includes(kind)) return;
      const name = mailJoinName(bot);
      const when = Number.isFinite(at) ? Math.min(at, now()) : now();
      const key = keyOf(noteId, note);
      // A new line is to one bot or to everyone; only a row kept before `addressed` was may be null.
      const mailAddressed = kind === "mail" ? (addressed === "one" ? "one" : "everyone") : null;
      const askFlag = ask === true || addressed === "one" ? 1 : 0;
      if (isOwedAsk({ kind, note, addressed: mailAddressed, ask: askFlag })) {
        sql.exec(
          "INSERT INTO ws_bot_inbox (bot, note_key, note_id, note, kind, area, sender, at, ask, thread, addressed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(bot, note_key) DO UPDATE SET note = excluded.note, kind = excluded.kind, area = excluded.area, sender = excluded.sender, at = MAX(at, excluded.at), ask = MAX(ask, excluded.ask), thread = CASE WHEN excluded.kind = 'mail' AND excluded.addressed IS NOT 'one' THEN thread ELSE excluded.thread END, addressed = CASE WHEN ws_bot_inbox.addressed = 'one' OR excluded.addressed = 'one' THEN 'one' ELSE excluded.addressed END",
          name,
          key,
          noteId,
          note,
          kind,
          area,
          from,
          when,
          askFlag,
          (kind === "comment" || kind === "mail") && typeof thread === "string" && thread !== "" ? thread : null,
          mailAddressed,
        );
      }
      events.record({ bot: name, event: "asked", noteKey: key, note, mailKind: kind === "routine" ? "routine" : ask === true ? "ask" : "note", addressed: kind === "routine" ? null : addressed, from, at: when });
      prune(name, now());
    },
    /** `bot` wrote in this note at `at`: what was waiting there from before then is answered. */
    clear(bot, { noteId = null, note = "" }, at) {
      if (!Number.isFinite(at)) return;
      const name = mailJoinName(bot);
      const key = keyOf(noteId, note);
      const answered = waitingIn(name, key, at);
      if (answered.length === 0) return;
      sql.exec("DELETE FROM ws_bot_inbox WHERE bot = ? AND note_key = ? AND at <= ?", name, key, at);
      for (const row of answered) events.record({ bot: name, event: "answered", noteKey: key, note: row.note, mailKind: row.kind === "routine" ? "routine" : Number(row.ask ?? 0) === 1 ? "ask" : "note", at });
    },
    /**
     * The ask `bot` was sent here at `at` is closed by finished work (`askUntil.js`): the item goes, or, when newer lines
     * wait there too, stays as plain mail.
     */
    closeAsk(bot, { noteId = null, note = "" }, at, { where = null } = {}) {
      if (!Number.isFinite(at)) return;
      const name = mailJoinName(bot);
      const key = keyOf(noteId, note);
      const closed = waitingIn(name, key);
      sql.exec("DELETE FROM ws_bot_inbox WHERE bot = ? AND note_key = ? AND at <= ?", name, key, at);
      sql.exec("UPDATE ws_bot_inbox SET ask = 0 WHERE bot = ? AND note_key = ?", name, key);
      if (closed.some((row) => Number(row.ask ?? 0) === 1)) events.record({ bot: name, event: "closed", noteKey: key, note: closed[0].note, mailKind: "ask", by: "work", where, at: now() });
    },
    /**
     * A close line in a mail note closes its thread for whoever was waiting there (`botMail.js`): by the bot or anyone.
     * Every mail item in that note up to the close, of any bot, that is in its thread (or has none) leaves the queue.
     * `{closed: n}`, 0 when nothing waited.
     */
    closeThread({ noteId = null, note = "" } = {}, thread, at) {
      if (!Number.isFinite(at)) return { closed: 0 };
      const key = keyOf(noteId, note);
      const closing = all(sql.exec("SELECT * FROM ws_bot_inbox WHERE note_key = ? AND kind = 'mail' AND at <= ?", key, at)).filter((row) => row.thread === null || row.thread === undefined || row.thread === thread);
      for (const row of closing) {
        sql.exec("DELETE FROM ws_bot_inbox WHERE bot = ? AND note_key = ?", row.bot, key);
        events.record({ bot: row.bot, event: "closed", noteKey: key, note: row.note, mailKind: Number(row.ask ?? 0) === 1 ? "ask" : "note", by: "thread", at: now() });
      }
      return { closed: closing.length };
    },
    /**
     * `bot` closed what waits for it in this note without answering there (won't reply): it leaves the queue, and the
     * log keeps who closed it, when, and where the answer went if it names one. `{closed: n}`, 0 when nothing waited.
     */
    close(bot, { noteId = null, note = "" }, { where = null, reason = null } = {}) {
      const name = mailJoinName(bot);
      if (name === "") return { closed: 0 };
      const key = keyOf(noteId, note);
      const waiting = waitingIn(name, key);
      if (waiting.length === 0) return { closed: 0 };
      sql.exec("DELETE FROM ws_bot_inbox WHERE bot = ? AND note_key = ?", name, key);
      for (const row of waiting) events.record({ bot: name, event: "closed", noteKey: key, note: row.note, mailKind: row.kind === "routine" ? "routine" : Number(row.ask ?? 0) === 1 ? "ask" : "note", by: "bot", where, reason, at: now() });
      return { closed: waiting.length };
    },
    /** `bot`'s own connection read this note at `at`: what waited for it there is read. Logged once per arrival. */
    read(bot, { noteId = null, note = "" }, at = now()) {
      const name = mailJoinName(bot);
      if (name === "" || !Number.isFinite(at)) return;
      const key = keyOf(noteId, note);
      const fresh = waitingIn(name, key, at).filter(unread);
      if (fresh.length === 0) return;
      sql.exec("UPDATE ws_bot_inbox SET read_at = ? WHERE bot = ? AND note_key = ? AND at <= ?", at, name, key, at);
      for (const row of fresh) events.record({ bot: name, event: "read", noteKey: key, note: row.note, mailKind: row.kind === "routine" ? "routine" : Number(row.ask ?? 0) === 1 ? "ask" : "note", at });
    },
    /** `bot` answered its routines in `area` at `at` (its own mail note there, `areaRoutines.js` `recordMail`). */
    clearRoutines(bot, area, at) {
      if (!Number.isFinite(at)) return;
      const name = mailJoinName(bot);
      const answered = all(sql.exec("SELECT * FROM ws_bot_inbox WHERE bot = ? AND area = ? AND kind = 'routine'", name, area)).filter((row) => Number(row.at) <= at);
      if (answered.length === 0) return;
      sql.exec("DELETE FROM ws_bot_inbox WHERE bot = ? AND area = ? AND kind = 'routine' AND at <= ?", name, area, at);
      for (const row of answered) events.record({ bot: name, event: "answered", noteKey: row.note_key, note: row.note, mailKind: "routine", at });
    },
    /**
     * `bot` checked in: its time is kept, and it is handed what is owed it in notes `sees` lets this reader read,
     * newest first. `[{kind, note, area, from, at, ask, thread?}]`; paths and names only (`thread` on a comment item).
     */
    check(bot, sees = () => true, at = now()) {
      const name = mailJoinName(bot);
      if (name === "") return [];
      sql.exec("INSERT INTO ws_bot_checks (bot, at) VALUES (?, ?) ON CONFLICT(bot) DO UPDATE SET at = excluded.at", name, at);
      sql.exec("DELETE FROM ws_bot_checks WHERE bot NOT IN (SELECT bot FROM ws_bot_checks ORDER BY at DESC LIMIT ?)", MAX_CHECKS);
      prune(name, at);
      const items = [];
      for (const row of all(sql.exec("SELECT * FROM ws_bot_inbox WHERE bot = ? ORDER BY at DESC", name))) {
        const path = pathOf(row);
        if (path === null) {
          sql.exec("DELETE FROM ws_bot_inbox WHERE bot = ? AND note_key = ?", name, row.note_key);
          continue;
        }
        if (!sees(path) || !isOwedAsk({ ...row, note: path })) continue;
        const comment = row.kind === "comment" && typeof row.thread === "string" && row.thread !== "";
        items.push({ kind: row.kind, note: path, area: row.area ?? null, from: row.sender ?? null, at: Number(row.at), ask: row.kind === "mail", ...(comment ? { thread: row.thread } : {}) });
      }
      return items;
    },
    /**
     * `bot` wrote its own line at `at`: it is reached, so it counts as a check-in (Dev, 2026-11-27: Muse answered mail
     * from its own login and its card still said "Not checking yet"). Only its bound login writes as it (`mail.js`), and
     * a later check-in is never moved back.
     */
    seen(bot, at) {
      const name = mailJoinName(bot);
      if (name === "" || !Number.isFinite(at)) return;
      const when = Math.min(at, now());
      sql.exec("INSERT INTO ws_bot_checks (bot, at) VALUES (?, ?) ON CONFLICT(bot) DO UPDATE SET at = MAX(at, excluded.at)", name, when);
    },
    /** When `bot` last checked in, or null for never. */
    lastCheck(bot) {
      const row = all(sql.exec("SELECT at FROM ws_bot_checks WHERE bot = ?", mailJoinName(bot)))[0];
      return row === undefined ? null : Number(row.at);
    },
    /** Every bot's last check-in: `[{bot, at}]`, by mail name. */
    checks() {
      return all(sql.exec("SELECT bot, at FROM ws_bot_checks ORDER BY bot")).map((row) => ({ bot: row.bot, at: Number(row.at) }));
    },
    /**
     * How many items are owed an answer to each bot in notes `sees` lets this reader read (`isOwedAsk`; unreplied),
     * how many of them are mail, and how many its bot has not read since their newest line: `[{bot, count, asks,
     * unread}]`. `unread` is a subset of `count`. Read state is the bot's own, never a person's, and counted only where
     * the reader may read the note (reviewed by Sayo and Billy before it showed, Grok Bot's condition, 2026-12-01).
     */
    counts(sees = () => true) {
      const counted = new Map();
      for (const row of all(sql.exec("SELECT * FROM ws_bot_inbox ORDER BY bot"))) {
        const path = pathOf(row);
        if (path === null || !sees(path) || !isOwedAsk({ ...row, note: path })) continue;
        const was = counted.get(row.bot) ?? { count: 0, asks: 0, unread: 0 };
        counted.set(row.bot, { count: was.count + 1, asks: was.asks + (row.kind === "mail" ? 1 : 0), unread: was.unread + (unread(row) ? 1 : 0) });
      }
      return [...counted].map(([bot, each]) => ({ bot, count: each.count, asks: each.asks, unread: each.unread }));
    },
    /**
     * Every item owed an answer that arrived at or after `since` and its bot has not read since its newest line:
     * `[{bot, at}]`, for the wake (`botWake.js`). Names and times only; any reader's clearance is the bot's own check's.
     */
    unread(since) {
      return all(sql.exec("SELECT * FROM ws_bot_inbox WHERE at >= ? AND (read_at IS NULL OR read_at < at)", since))
        .filter((row) => isOwedAsk(row))
        .map((row) => ({ bot: row.bot, at: Number(row.at) }));
    },
    /** The event log, for the scorecard's reads (`botEvents.js`). */
    events,
  };
}
