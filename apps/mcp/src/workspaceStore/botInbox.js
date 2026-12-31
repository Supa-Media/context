/**
 * What is waiting for each bot, and when each last checked (`docs/decisions/app-and-console/area-routines.md`, decided
 * by the owner, 2026-11-27: "design it in a lightweight way where the MCP can just return whether it has anything new
 * in its inbox or not, that way the loops don't burn a lot of tokens ... as long as the agent is pinging every 5
 * minutes it can be in good standing").
 *
 * Every routine sent to a bot, every mail line told to it and every comment that tags it (`routineClock.js` `send`,
 * `botMail.js`, `commentTags.js`) is kept here as one row per bot, note and thread (`ws_bot_asks`, agent mail v2
 * change 2, approved by Seyi 2026-12-05: "Only a reply or close in an ask's own thread clears it"), whether or not a
 * webhook took it, so a bot with no webhook finds it with one cheap call (`orient { for, check: true }`). Only what is
 * owed an answer is kept: a routine, a comment that tags the bot, or a mail line sent to that one bot by name
 * (`isOwedAsk`, the one rule every count reads). A note to everyone, an ack, a close and a line in a helper's own note
 * are not asks. The bot's own line in a mail ask's thread clears it, and a line in another thread of that note does
 * not; a close line in its thread, by the bot or anyone, drops it; a routine is also cleared where it is marked
 * answered. A mail ask whose thread left its note goes with it (`tidy`): dropped where it ended with nothing owed, moved
 * where it went on in another note. Rows older than two weeks go, and a bot keeps at most `MAX_PER_BOT`.
 *
 * The queue kept before (`ws_bot_inbox`, one row per bot and note) moves in once, each row tagged `legacy`: still
 * listed and counted in the bot's check, cleared by any line of its bot in that note as before, and never escalated or
 * dead-lettered (the doc's open choice "start clean", Workhorse's and Billy's conditions, 2026-12-05).
 *
 * Each add, read, answer and close is also appended to the bots' event log (`botEvents.js`), which keeps the history
 * this queue drops. `read_at` is the bot's own first read of an item's note since its newest line arrived: an item
 * with none, or an older one, is unread.
 *
 * What it keeps: note ids, paths, areas, who wrote and when. Never a message's words.
 */

import {preparePositions, positionAccepted, positionAsks} from "./positionMail.js";
import { refOfAsk } from "./positionConversations.js";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import { botEvents } from "./botEvents.js";
import { logCheck } from "./botCheckLog.js";
import { appAsks } from "../apps/bindings/asks.js";
import { helperOfNote } from "./botMail.js";
import { obligationLog } from "./obligationLog.js";
import { obligationId, obligations } from "./obligations.js";
import { dueOf } from "./asks/answerBy.js";
import { threadPlace } from "./askThread.js";
import { moveRows } from "./mailAdopt.js";
import { addBlockerColumns, addTaskBlocks, blockAsk, blockTask, blockerOf, positionBlocker, reopenSet, taskBlocks } from "./askBlockers.js";

const { mailJoinName } = areaBots;

/**
 * One row per ask: `thread_key` is a mail line's thread id or a comment's thread, and '' for a routine or a row moved
 * in without one. `legacy` is 1 for a row moved in from `ws_bot_inbox` (see the head of this file).
 */
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS ws_bot_asks (bot TEXT NOT NULL, note_key TEXT NOT NULL, thread_key TEXT NOT NULL DEFAULT '', note_id TEXT, note TEXT NOT NULL, kind TEXT NOT NULL, area TEXT, sender TEXT, at INTEGER NOT NULL, ask INTEGER NOT NULL DEFAULT 0, read_at INTEGER, thread TEXT, addressed TEXT, legacy INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (bot, note_key, thread_key))",
  "CREATE INDEX IF NOT EXISTS ws_bot_asks_note ON ws_bot_asks (note_key)",
  "CREATE TABLE IF NOT EXISTS ws_bot_checks (bot TEXT PRIMARY KEY, at INTEGER NOT NULL)",
];
/** The queue kept before asks were per thread: moved into `ws_bot_asks` once, then dropped. */
const LEGACY_TABLE = "ws_bot_inbox";
/** A pending item older than this is dropped: a bot that never checked in two weeks is not working that queue. */
export const BOT_INBOX_KEPT_MS = 14 * 24 * 60 * 60 * 1000;
/** Items one bot keeps; the oldest go first. */
export const MAX_PER_BOT = 50;
/** Bots whose last check-in is kept; anyone who may read can check in under a name, so the oldest go first. */
export const MAX_CHECKS = 200;
/** `doc`: an ask written in a note's body or a comment, `@bot` with a time (agent mail v2 change 6, `docAsks.js`). */
export const BOT_INBOX_KINDS = Object.freeze(["mail", "routine", "comment", "doc", "board"]);

/**
 * Whether an inbox row is owed an answer by its bot, the one rule every count reads (counts, check, the scorecard's
 * waiting and open; Seyi, 2026-12-04): a routine, a comment that tagged the bot, or a mail line sent to that one bot
 * by name. A note to everyone, an ack, a close and a line in a helper's own note are not asks. A row kept before
 * `addressed` was (null) falls back to its `ask` flag.
 */
export function isOwedAsk(row) {
  if (row?.kind === "board") return false;
  if (row === null || typeof row !== "object") return false;
  if (row.kind === "routine" || row.kind === "comment" || row.kind === "doc") return true;
  if (row.kind !== "mail") return false;
  if (helperOfNote(row.note) !== null) return false;
  if (row.addressed === "one") return true;
  if (row.addressed === null || row.addressed === undefined) return Number(row.ask ?? 0) === 1;
  return false;
}

/**
 * A person's message to everyone in a group the bot is in (`mail/botGroups.js`, SUPA-292), as `addressed` keeps it: its
 * bots hear it in their check, and nobody owes it an answer, so it is listed until its bot reads the note or writes in
 * the thread. It is never counted, escalated or handed to a bot outside the group.
 */
export const TO_GROUP = "group";
const isGroupLine = (row) => row?.kind === "mail" && row.addressed === TO_GROUP;

/**
 * Whether a row is kept and listed in its bot's check: every owed ask, a person's message to its group, and a mention on the workspace board
 * (`boardWatch.js`, agent mail v2 change 10: "an @mention creates an inbox item only for a bot that could read the
 * post"). A board post is an FYI, so its item is listed but never owed: no count, no wake, no escalation or dead letter.
 */
export function isListed(row) {
  return row?.kind === "board" || isGroupLine(row) || isOwedAsk(row);
}

/**
 * The one-time move of the queue kept before asks were per thread (`ws_bot_inbox`): its columns are brought up to
 * date first (`addAskColumn`, the earlier migrations), then each row it still owes comes in as a `legacy` ask under
 * its newest thread, and the old table goes. A second run finds no old table and does nothing.
 */
function moveLegacyQueue(sql) {
  const found = all(sql.exec(`SELECT name FROM pragma_table_info('${LEGACY_TABLE}')`));
  if (found.length === 0) return 0;
  addAskColumn(sql);
  const held = all(sql.exec(`SELECT * FROM ${LEGACY_TABLE}`));
  let moved = 0;
  for (const row of held) {
    if (!isOwedAsk(row)) continue;
    const threadKey = row.kind !== "routine" && typeof row.thread === "string" ? row.thread : "";
    sql.exec(
      "INSERT OR IGNORE INTO ws_bot_asks (bot, note_key, thread_key, note_id, note, kind, area, sender, at, ask, read_at, thread, addressed, legacy) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      row.bot,
      row.note_key,
      threadKey,
      row.note_id ?? null,
      row.note,
      row.kind,
      row.area ?? null,
      row.sender ?? null,
      Number(row.at),
      Number(row.ask ?? 0),
      row.read_at ?? null,
      row.thread ?? null,
      row.addressed ?? null,
    );
    moved += 1;
  }
  sql.exec(`DROP TABLE ${LEGACY_TABLE}`);
  return moved;
}

/** `due`: when an ask is due, epoch ms, or null when it names no time (a doc ask always does, change 6). */
function addDueColumn(sql) {
  const columns = all(sql.exec("SELECT name FROM pragma_table_info('ws_bot_asks')")).map((column) => column.name);
  if (!columns.includes("due")) sql.exec("ALTER TABLE ws_bot_asks ADD COLUMN due INTEGER");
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
  // The move into `ws_bot_asks` (`moveLegacyQueue`) leaves out what is no longer owed.
}

/**
 * The seat an ask was sent to (the area the bot held when asked, `botMail.js`), and the hand-over that moved it
 * (`botHandover.js`: from which bot, when, and why). Null for asks kept before these columns, or never handed over.
 */
function addHandoverColumns(sql) {
  const columns = all(sql.exec("SELECT name FROM pragma_table_info('ws_bot_asks')")).map((column) => column.name);
  if (!columns.includes("seat")) sql.exec("ALTER TABLE ws_bot_asks ADD COLUMN seat TEXT");
  if (!columns.includes("handed_from")) sql.exec("ALTER TABLE ws_bot_asks ADD COLUMN handed_from TEXT");
  if (!columns.includes("handed_at")) sql.exec("ALTER TABLE ws_bot_asks ADD COLUMN handed_at INTEGER");
  if (!columns.includes("handed_why")) sql.exec("ALTER TABLE ws_bot_asks ADD COLUMN handed_why TEXT");
  // `expects`: 'accept' for an Answer to this bot's own ask, which it accepts or asks again (`mailStanding.js`).
  if (!columns.includes("expects")) sql.exec("ALTER TABLE ws_bot_asks ADD COLUMN expects TEXT");
  // `since`: when what a doc row asks began waiting, where that is before its bot was asked; null where nobody said (`waits`).
  if (!columns.includes("since")) sql.exec("ALTER TABLE ws_bot_asks ADD COLUMN since INTEGER");
}

/** Whether an item is unread: its bot has not read its note since its newest line. */
const unread = (row) => row.read_at === null || row.read_at === undefined || Number(row.read_at) < Number(row.at);

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const keyOf = (noteId, note) => (typeof noteId === "string" && noteId !== "" ? noteId : `path:${note}`);
const threadOf = (thread) => (typeof thread === "string" && thread !== "" ? thread : null);
const mailKindOf = (row) => (row.kind === "routine" ? "routine" : Number(row.ask ?? 0) === 1 ? "ask" : "note");

/**
 * Whether a line in `thread` answers this row: a mail ask only in its own thread (change 2); a routine, a comment
 * item and a legacy row (one per note, kept before threads) by any line in the note, as before. No thread: any row.
 */
const answeredIn = (thread) => (row) => !appAsks.isKept(row) && (thread === null || (row.kind !== "mail" && row.kind !== "board") || Number(row.legacy ?? 0) === 1 || row.thread_key === thread);

/** What the size limit keeps: what is owed before a group's messages, and the newest of each. */
const KEPT_FIRST = `addressed IS '${TO_GROUP}', at DESC`;

/**
 * The obligation a queue row is, for the obligation log (SUPA-255): the id `obligations.js` gives the same ask (source,
 * note, thread, bot), so one held in both is logged once. Null for a row that owes nothing, and for a row
 * only a save moves on, which the app that keeps it logs itself (`apps/objectAsks.js`).
 */
export function queueObligation(row) {
  if (row === null || typeof row !== "object" || appAsks.isKept(row) || !isOwedAsk(row)) return null;
  const source = row.kind === "mail" ? "mail" : row.kind === "routine" ? "routine" : "comment";
  const kind = row.kind === "mail" ? "mail" : row.kind === "routine" ? "routine" : row.kind === "doc" ? "doc" : "comment";
  const thread = row.kind === "routine" ? String(row.area ?? "") : String(row.thread_key ?? "");
  return { id: obligationId(source, String(row.note_key), thread, String(row.bot)), kind };
}

/**
 * `{add, clear, closeAsk, closeThread, close, read, clearRoutines, check, seen, lastCheck, checks, counts, events}` over
 * the object's SQL. `rows.byNoteId` gives a note's path now, so an item follows its note through a move, and one whose
 * note is gone is dropped.
 *
 * @param {any} sql
 * @param {{rows?: any, now?: () => number}} deps
 */
export function botInbox(sql, { rows = null, objects = null, now = Date.now, directory = () => null, orgCore = () => false } = {}) {
  preparePositions(sql);
  obligations(sql);
  for (const statement of SCHEMA) sql.exec(statement);
  addDueColumn(sql);
  const events = botEvents(sql, { now });
  addHandoverColumns(sql);
  addBlockerColumns(sql, "ws_bot_asks");
  addTaskBlocks(sql);
  moveLegacyQueue(sql);
  const owedLog = obligationLog(sql, { now });
  /** Log one queue row's obligation leaving the queue as `event` (fulfilled, cleared or stale). */
  const logLeft = (event, row, at, extra = {}) => {
    const owed = queueObligation(row);
    if (owed !== null) owedLog[event]({ id: owed.id, at, ...extra });
  };

  /** The items `bot` has waiting in one note at or before `at`, before they are cleared: what the log records. */
  const waitingIn = (bot, key, at = Infinity) => all(sql.exec("SELECT rowid AS id, * FROM ws_bot_asks WHERE bot = ? AND note_key = ?", bot, key)).filter((row) => Number(row.at) <= at);
  const drop = (row) => sql.exec("DELETE FROM ws_bot_asks WHERE rowid = ?", row.id);

  function prune(bot, at) {
    // What the age and size limits drop unanswered is logged `stale`, before it goes; one already fulfilled is not
    // open in the log, so it is never marked stale (SUPA-255).
    const going = [
      ...all(sql.exec(`SELECT * FROM ws_bot_asks WHERE at < ? AND NOT (${appAsks.keptWhere})`, at - BOT_INBOX_KEPT_MS)),
      ...all(sql.exec(`SELECT * FROM ws_bot_asks WHERE bot = ? AND NOT (${appAsks.keptWhere}) AND rowid NOT IN (SELECT rowid FROM ws_bot_asks WHERE bot = ? AND NOT (${appAsks.keptWhere}) ORDER BY ${KEPT_FIRST} LIMIT ?)`, bot, bot, MAX_PER_BOT)),
    ];
    for (const row of going) logLeft("stale", row, at, { by: "queue" });
    sql.exec(`DELETE FROM ws_bot_asks WHERE at < ? AND NOT (${appAsks.keptWhere})`, at - BOT_INBOX_KEPT_MS);
    sql.exec(`DELETE FROM ws_bot_asks WHERE bot = ? AND NOT (${appAsks.keptWhere}) AND rowid NOT IN (SELECT rowid FROM ws_bot_asks WHERE bot = ? AND NOT (${appAsks.keptWhere}) ORDER BY ${KEPT_FIRST} LIMIT ?)`, bot, bot, MAX_PER_BOT);
  }

  /** The item's path now, or null when its note is gone. */
  function pathOf(row) {
    if (rows === null || typeof rows.byNoteId !== "function" || typeof row.note_id !== "string" || row.note_id === "") return row.note;
    return rows.byNoteId(row.note_id)?.path ?? null;
  }

  /**
   * The mail asks of `bot` (every bot's with none) whose thread is no longer in its note (`askThread.js`): one that
   * ended with nothing owed leaves the queue, and one live in another note follows it there, with its state and
   * obligation (`mailAdopt.js` `moveRows`). Any doubt leaves the ask where it is.
   */
  function tidy(bot = null, at = now()) {
    const held = all(sql.exec(`SELECT rowid AS id, * FROM ws_bot_asks WHERE kind = 'mail' AND thread_key != ''${bot === null ? "" : " AND bot = ?"}`, ...(bot === null ? [] : [bot])));
    for (const row of held) {
      const place = threadPlace(sql, objects, { noteId: row.note_id, thread: row.thread_key, sender: row.sender, at: Number(row.at), names: [row.bot, row.handed_from] }, at);
      if (place === null) continue;
      if (place.ended) {
        drop(row);
        logLeft("cleared", row, at, { by: "thread", outcome: "closed" });
        events.record({ bot: row.bot, event: "closed", noteKey: row.note_key, note: row.note, mailKind: mailKindOf(row), by: "thread", at });
        continue;
      }
      const path = rows?.byNoteId?.(place.movedTo)?.path ?? null;
      if (path !== null) moveRows(sql, row.note_id, row.note, place.movedTo, path, { threads: [row.thread_key], rest: false });
    }
  }

  return {
    tidy,
    /**
     * One item for `bot` per note and thread: kept once, with its newest time and sender. Only what is owed an answer
     * (`isOwedAsk`) is kept; every line is still logged as asked, since the scorecard counts the notes too. A new line
     * in the thread of a legacy row makes it a v2 ask, its clock starting with that line.
     */
    add({ bot, noteId = null, note, kind, area = null, from = null, at = now(), ask = false, addressed = null, thread = null, threadKey = null, due = null, seat = null, expects = null }) {
      if (typeof bot !== "string" || bot === "" || typeof note !== "string" || note === "" || !BOT_INBOX_KINDS.includes(kind)) return;
      const name = mailJoinName(bot);
      const when = Number.isFinite(at) ? Math.min(at, now()) : now();
      const key = keyOf(noteId, note);
      // A new line is to one bot, its group or everyone; only a row kept before `addressed` was may be null.
      const mailAddressed = kind === "mail" ? (addressed === "one" || addressed === TO_GROUP ? addressed : "everyone") : null;
      const askFlag = (ask === true && addressed !== TO_GROUP) || addressed === "one" ? 1 : 0;
      const itemThread = (kind === "comment" || kind === "mail" || kind === "doc" || kind === "board") ? threadOf(thread) : null;
      // A doc ask is one row per line or comment it was read from (`docAsks.js`), keyed by that, not by a mail thread.
      const rowThreadKey = kind === "doc" ? String(threadKey ?? "") : itemThread ?? "";
      const dueAt = Number.isFinite(due) ? Number(due) : null;
      // A message to the group leaves an ask already waiting in its thread, and that ask's clock, as they are.
      const asked = mailAddressed === TO_GROUP && waitingIn(name, key).some((row) => row.thread_key === rowThreadKey && isOwedAsk(row));
      if (!asked && isListed({ kind, note, addressed: mailAddressed, ask: askFlag })) {
        sql.exec(
          `INSERT INTO ws_bot_asks (bot, note_key, thread_key, note_id, note, kind, area, sender, at, ask, thread, addressed, legacy, due, seat, expects) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?) ON CONFLICT(bot, note_key, thread_key) DO UPDATE SET note = excluded.note, kind = excluded.kind, area = excluded.area, sender = excluded.sender, at = MAX(at, excluded.at), ask = MAX(ask, excluded.ask), thread = excluded.thread, addressed = CASE WHEN ws_bot_asks.addressed = 'one' OR excluded.addressed = 'one' THEN 'one' ELSE excluded.addressed END, legacy = 0, due = COALESCE(excluded.due, ws_bot_asks.due), seat = COALESCE(excluded.seat, ws_bot_asks.seat), expects = excluded.expects, ${reopenSet("ws_bot_asks", "at")}`,
          name,
          key,
          rowThreadKey,
          noteId,
          note,
          kind,
          area,
          from,
          when,
          askFlag,
          itemThread,
          mailAddressed,
          dueAt,
          seat,
          expects,
        );
        if (kind === "mail" && noteId !== null) obligations(sql).asked({ noteId, thread: rowThreadKey, owedBy: name }, from);
        const owed = queueObligation({ bot: name, note_key: key, thread_key: rowThreadKey, kind, note, area, addressed: mailAddressed, ask: askFlag });
        if (owed !== null) owedLog.opened({ id: owed.id, kind: owed.kind, bot: name, noteId, path: note, at: when, by: from });
      }
      events.record({ bot: name, event: "asked", noteKey: key, note, mailKind: kind === "routine" ? "routine" : ask === true ? "ask" : "note", addressed: kind === "routine" ? null : addressed === TO_GROUP ? "everyone" : addressed, from, at: when });
      prune(name, now());
    },
    /**
     * `bot` wrote in this note at `at`: what was waiting there from before then is answered. With `thread`, the line
     * is in that thread, and only that thread's mail asks are answered (`answeredIn`).
     */
    clear(bot, { noteId = null, note = "" }, at, { thread = null } = {}) {
      if (!Number.isFinite(at)) return;
      const name = mailJoinName(bot);
      const key = keyOf(noteId, note);
      const answered = waitingIn(name, key, at).filter(answeredIn(threadOf(thread)));
      for (const row of answered) {
        drop(row);
        logLeft("fulfilled", row, at, { by: name, outcome: "replied" });
        events.record({ bot: name, event: "answered", noteKey: key, note: row.note, mailKind: mailKindOf(row), at });
      }
    },
    /**
     * A doc ask (`docAsks.js`) left its note: its line was ticked, struck, edited or removed, its comment thread was
     * resolved, or its bot answered in that thread. Only that one row goes, logged as closed by the doc.
     */
    dropDoc(bot, { noteId = null, note = "" }, threadKey) {
      const name = mailJoinName(bot);
      const key = keyOf(noteId, note);
      const gone = all(sql.exec("SELECT rowid AS id, * FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND thread_key = ? AND kind = 'doc'", name, key, String(threadKey ?? "")));
      for (const row of gone) {
        drop(row);
        logLeft("cleared", row, now(), { by: "doc", outcome: "resolved" });
        events.record({ bot: name, event: "closed", noteKey: key, note: row.note, mailKind: "ask", by: "doc", at: now() });
      }
      return { closed: gone.length };
    },
    /**
     * When what a note's doc asks are about began waiting, whoever is asked now: `starts` by thread key. Said on every
     * row of each, and a hand-over (`botHandover.js`) takes it along.
     */
    waits({ noteId = null, note = "" }, starts) {
      for (const row of all(sql.exec("SELECT rowid AS id, thread_key, since FROM ws_bot_asks WHERE note_key = ? AND kind = 'doc'", keyOf(noteId, note)))) {
        const since = starts.get(row.thread_key);
        if (Number.isFinite(since) && row.since !== since) sql.exec("UPDATE ws_bot_asks SET since = ? WHERE rowid = ?", since, row.id);
      }
    },
    /** Those starts, the earliest of each, a Map by thread key: none where nobody said one or nobody is asked. */
    waitedSince({ noteId = null, note = "" }) {
      return new Map(all(sql.exec("SELECT thread_key, MIN(since) AS since FROM ws_bot_asks WHERE note_key = ? AND kind = 'doc' AND since IS NOT NULL GROUP BY thread_key", keyOf(noteId, note))).map((row) => [row.thread_key, Number(row.since)]));
    },
    /**
     * The ask `bot` was sent here at `at` is closed by finished work (`askUntil.js`): the item goes, or, when newer lines
     * wait there too, stays as plain mail. With `thread`, only that thread's ask (and legacy rows) close.
     */
    closeAsk(bot, { noteId = null, note = "" }, at, { where = null, thread = null } = {}) {
      if (!Number.isFinite(at)) return;
      const name = mailJoinName(bot);
      const key = keyOf(noteId, note);
      const closed = waitingIn(name, key).filter(answeredIn(threadOf(thread)));
      for (const row of closed) {
        if (Number(row.at) <= at) {
          drop(row);
          logLeft("cleared", row, now(), { by: "work", outcome: "closed" });
        } else sql.exec("UPDATE ws_bot_asks SET ask = 0 WHERE rowid = ?", row.id);
      }
      if (closed.some((row) => Number(row.ask ?? 0) === 1)) events.record({ bot: name, event: "closed", noteKey: key, note: closed[0].note, mailKind: "ask", by: "work", where, at: now() });
    },
    /**
     * A close line in a mail note closes its thread for whoever was waiting there (`botMail.js`): by the bot or anyone.
     * Every mail item in that note up to the close, of any bot, in that thread (or a legacy one with no thread) leaves
     * the queue. `{closed: n}`, 0 when nothing waited.
     */
    closeThread({ noteId = null, note = "" } = {}, thread, at) {
      if (!Number.isFinite(at)) return { closed: 0 };
      const key = keyOf(noteId, note);
      const wanted = threadOf(thread);
      const closing = all(sql.exec("SELECT rowid AS id, * FROM ws_bot_asks WHERE note_key = ? AND kind IN ('mail', 'board') AND at <= ?", key, at)).filter((row) => row.thread_key === (wanted ?? "") || (Number(row.legacy ?? 0) === 1 && row.thread_key === ""));
      for (const row of closing) {
        drop(row);
        logLeft("cleared", row, at, { by: "thread", outcome: "closed" });
        events.record({ bot: row.bot, event: "closed", noteKey: key, note: row.note, mailKind: Number(row.ask ?? 0) === 1 ? "ask" : "note", by: "thread", at: now() });
      }
      return { closed: closing.length };
    },
    /**
     * `bot` closed what waits for it in this note without answering there (won't reply): every thread's item leaves
     * the queue, and the log keeps who closed it, when, and where the answer went if it names one. `{closed: n}`.
     */
    close(bot, { noteId = null, note = "" }, { where = null, reason = null } = {}) {
      const name = mailJoinName(bot);
      if (name === "") return { closed: 0 };
      const key = keyOf(noteId, note);
      const waiting = waitingIn(name, key).filter((row) => !appAsks.isKept(row));
      if (waiting.length === 0) return { closed: 0 };
      sql.exec(`DELETE FROM ws_bot_asks WHERE bot = ? AND note_key = ? AND NOT (${appAsks.keptWhere})`, name, key);
      for (const row of waiting) {
        logLeft("cleared", row, now(), { by: name, outcome: "closed" });
        events.record({ bot: name, event: "closed", noteKey: key, note: row.note, mailKind: mailKindOf(row), by: "bot", where, reason, at: now() });
      }
      return { closed: waiting.length };
    },
    /** `bot`'s own connection read this note at `at`: what waited for it there is read. Logged once per arrival. */
    read(bot, { noteId = null, note = "" }, at = now()) {
      const name = mailJoinName(bot);
      if (name === "" || !Number.isFinite(at)) return;
      const key = keyOf(noteId, note);
      const fresh = waitingIn(name, key, at).filter(unread);
      if (fresh.length === 0) return;
      sql.exec("UPDATE ws_bot_asks SET read_at = ? WHERE bot = ? AND note_key = ? AND at <= ?", at, name, key, at);
      for (const row of fresh) events.record({ bot: name, event: "read", noteKey: key, note: row.note, mailKind: mailKindOf(row), at });
    },
    /** `bot` answered its routines in `area` at `at` (its own mail note there, `botWork.js` `recordMail`). */
    clearRoutines(bot, area, at) {
      if (!Number.isFinite(at)) return;
      const name = mailJoinName(bot);
      const answered = all(sql.exec("SELECT * FROM ws_bot_asks WHERE bot = ? AND area = ? AND kind = 'routine'", name, area)).filter((row) => Number(row.at) <= at);
      if (answered.length === 0) return;
      sql.exec("DELETE FROM ws_bot_asks WHERE bot = ? AND area = ? AND kind = 'routine' AND at <= ?", name, area, at);
      for (const row of answered) {
        logLeft("fulfilled", row, at, { by: name, outcome: "replied" });
        events.record({ bot: name, event: "answered", noteKey: row.note_key, note: row.note, mailKind: "routine", at });
      }
    },
    /**
     * `bot` checked in: its time is kept, and it is handed what is owed it in notes `sees` lets this reader read,
     * newest first. `[{kind, note, area, from, at, ask, thread?, legacy?}]`; paths and names only (`thread` on a mail or comment
     * item; `legacy` on an ask kept before asks were per thread).
     */
    /** `bot` records a blocker on one of its asks, by the work key its check-in gave (`askBlockers.js`). */
    block(bot, { workKey, task, version, on, until }, at = now()) {
      const name = mailJoinName(bot);
      if (name === "") return false;
      // A project, step or decision has no ask row: its blocker is kept by task id and version.
      if (workKey == null) return blockTask(sql, { bot: name, task, version, on, until, at });
      if (blockAsk(sql, { bot: name, workKey, on, until, at })) return true;
      // Role mail to a position a bot holds has no obligation of the bot's to carry a blocker: the task id and
      // version the bot saw keep it instead, the same way as a project's (`orient/workList.js` `withTaskBlock`).
      return task != null && blockTask(sql, { bot: name, task, version, on, until, at });
    },
    /** `bot`'s blockers on tasks that aren't asks (`askBlockers.js` `taskBlocks`). */
    taskBlocks(bot, at = now()) {
      const name = mailJoinName(bot);
      return name === "" ? [] : taskBlocks(sql, name, at);
    },
    check(bot, sees = () => true, at = now(), work = false) {
      const name = mailJoinName(bot);
      if (name === "") return [];
      sql.exec("INSERT INTO ws_bot_checks (bot, at) VALUES (?, ?) ON CONFLICT(bot) DO UPDATE SET at = excluded.at", name, at);
      logCheck(sql, name, at);
      sql.exec("DELETE FROM ws_bot_checks WHERE bot NOT IN (SELECT bot FROM ws_bot_checks ORDER BY at DESC LIMIT ?)", MAX_CHECKS);
      prune(name, at);
      return this.list(name, sees, at, work);
    },
    /** The same list without a check-in: nothing says the bot was here, so an idle bot's time is not moved (`workWake.js`). */
    list(bot, sees = () => true, at = now(), work = false) {
      const name = mailJoinName(bot);
      tidy(name, at);
      const items = [];
      for (const row of positionAsks(sql,directory(),sees,name,{orgCore:orgCore()})) {
        const note=pathOf(row);
        if (!note || !sees(note)) continue;
        const blocker = work ? positionBlocker(sql, { noteId: row.note_id, thread: row.thread, position: row.position }, at) : null;
        const due = dueOf(sql, { noteId: row.note_id, thread: row.thread, position: row.position });
        items.push({kind:"mail",position:row.position,thread:row.thread,from:row.sender,at:row.at,ask:true,note,...refOfAsk(sql,row),...(row.owedBy ? { owedBy: row.owedBy } : {}),...(due === null ? {} : { due }),...(row.expects ? { expects: row.expects } : {}),
          ...(work ? {workKey:["position",row.position,row.note_id,row.thread]} : {}),
          // Acked is accepted, as on any other mail (`askStates.js`): still owed, but not left unanswered (SUPA-309).
          ...(blocker ? { state: "blocked", blocker } : positionAccepted(sql, row, name, at) ? { state: "accepted" } : {})});
      }
      for (const row of all(sql.exec("SELECT rowid AS id, * FROM ws_bot_asks WHERE bot = ? ORDER BY at DESC", name))) {
        const path = pathOf(row);
        if (path === null) {
          drop(row);
          logLeft("cleared", row, at, { by: "note", outcome: "withdrawn" });
          continue;
        }
        if (!sees(path) || !isListed({ ...row, note: path }) || (isGroupLine(row) && !unread(row))) continue;
        const legacy = Number(row.legacy ?? 0) === 1;
        const threaded = (row.kind === "comment" || row.kind === "mail" || row.kind === "doc" || row.kind === "board") && typeof row.thread === "string" && row.thread !== "";
        const kept = row.due === null || row.due === undefined ? null : Number(row.due);
        const due = kept ?? (row.kind === "mail" && threaded ? dueOf(sql, { noteId: row.note_key, thread: row.thread, bot: name }) : null);
        // An ask handed over from another bot says so, and why (`botHandover.js`): names only.
        const handed = typeof row.handed_from === "string" && row.handed_from !== "" ? { handedFrom: row.handed_from, handedWhy: row.handed_why ?? null } : {};
        // A blocker its bot recorded (`askBlockers.js`): the work list reads the ask as waiting until it lapses.
        const blocker = work ? blockerOf(row, at) : null;
        items.push({ ...(work ? { workKey: [row.note_key, row.thread_key] } : {}), ...(blocker ? { state: "blocked", blocker } : {}), kind: row.kind, note: path, area: row.area ?? null, from: row.sender ?? null, at: Number(row.at), ask: (row.kind === "mail" && !isGroupLine(row)) || row.kind === "doc", ...(isGroupLine(row) ? { group: true } : {}), ...(threaded ? { thread: row.thread } : {}), ...(legacy ? { legacy: true } : {}), ...(row.expects ? { expects: row.expects } : {}), ...(Number.isFinite(due) ? { due } : {}), ...handed });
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
      logCheck(sql, name, when);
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
     * unread, unreadSince}]`. `unread` is a subset of `count`; `unreadSince` is when the oldest unread one that arrived after
     * the bot's last check-in arrived (left out with none), which says whether a Context managed bot missed its run
     * (`botPresence.cjs`): mail a run was already woken for doesn't count, read or not. Read state is the bot's own, never a person's, and counted only where
     * the reader may read the note (reviewed by Sayo and Billy before it showed, Grok Bot's condition, 2026-12-01).
     */
    counts(sees = () => true, only = undefined) {
      const counted = new Map();
      const paths = new Map();
      // One bot's count reads its own rows, never every bot's (`ws.mail.waiting`, asked beside most of a bot's calls).
      const checks = only === undefined ? sql.exec("SELECT bot, at FROM ws_bot_checks") : sql.exec("SELECT bot, at FROM ws_bot_checks WHERE bot = ?", only);
      const asks = only === undefined ? sql.exec("SELECT * FROM ws_bot_asks ORDER BY bot") : sql.exec("SELECT * FROM ws_bot_asks WHERE bot = ?", only);
      const checkedAt = new Map(all(checks).map((row) => [row.bot, Number(row.at)]));
      for (const row of [...all(asks), ...positionAsks(sql,directory(),sees,only,{orgCore:orgCore()})]) {
        // Many asks are of one mail note: where it is now is looked up once.
        const key = row.note_id || row.note;
        if (!paths.has(key)) paths.set(key, pathOf(row));
        const path = paths.get(key);
        if (path === null || !sees(path) || !isOwedAsk({ ...row, note: path })) continue;
        const was = counted.get(row.bot) ?? { count: 0, asks: 0, unread: 0, unreadSince: null };
        const isUnread = unread(row);
        const at = Number(row.assigned ?? row.at);
        // Only mail that arrived after its last check-in: a run since then was woken for it, read or not.
        const last = checkedAt.get(row.bot);
        const sinceRun = last === undefined || at > last;
        const unreadSince = isUnread && sinceRun && Number.isFinite(at) && (was.unreadSince === null || at < was.unreadSince) ? at : was.unreadSince;
        counted.set(row.bot, { count: was.count + 1, asks: was.asks + (row.kind === "mail" ? 1 : 0), unread: was.unread + (isUnread ? 1 : 0), unreadSince });
      }
      return [...counted].map(([bot, each]) => ({ bot, count: each.count, asks: each.asks, unread: each.unread, ...(each.unreadSince === null ? {} : { unreadSince: each.unreadSince }) }));
    },
    /**
     * Every item owed an answer that arrived at or after `since` and its bot has not read since its newest line:
     * `[{bot, at, note, noteId, from, thread}]`, for the wake (`botWake.js`). Names, paths and times only; the wake
     * names an ask's note only where the bot reads it (`hookClearance.js`).
     */
    unread(since) {
      const ask = (row, at) => ({ bot: row.bot, at, note: pathOf(row) ?? null, noteId: typeof row.note_id === "string" && row.note_id !== "" ? row.note_id : null, from: typeof row.sender === "string" && row.sender !== "" ? row.sender : null, thread: typeof row.thread === "string" && row.thread !== "" ? row.thread : null });
      return all(sql.exec("SELECT * FROM ws_bot_asks WHERE at >= ? AND (read_at IS NULL OR read_at < at)", since))
        .filter((row) => isOwedAsk(row))
        .map((row) => ask(row, Number(row.at)))
        .concat(positionAsks(sql, directory(), () => true, undefined, { orgCore: orgCore() })
          .filter(row => row.assigned >= since && pathOf(row) != null)
          .map(row => ask(row, row.assigned)));
    },
    /** The event log, for the scorecard's reads (`botEvents.js`). */
    events,
  };
}
