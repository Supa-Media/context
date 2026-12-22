/**
 * Agent Mail's reads (SUPA-292, "Load mail fast for the page and bots"): chats, threads, one thread, asks and
 * search, each at most `PAGE` items and a `next` (`schema.js`), each filtered by `visibleNotes` before anything is
 * counted (`seams.js`).
 *
 *   ws.mailrows.ask { ask, …, next? } → { served, …, people, notes, next }
 *     chats   { view: "inbox" | "team" }  → { chats, first }          one row a chat, newest first
 *     threads { chat | path, closed? }    → { threads, closed_count } open ones, or closed ones
 *     thread  { thread } or { path, thread: "t_…" } → { thread, messages }   messages newest first
 *     new     { path, name, since }       → { joined, etag, … }       a bot's new mail in one note (`fresh.js`)
 *     asks    {}                          → { you, directs, team, counts }   (`asks.js`)
 *     search  { q }                       → { found, hits }        `found` are people, on the first page (`search.js`)
 *
 * `people` names every id the answer uses, and `me` lists the reader's own; `notes` is each note it draws on with its path, which the gateway judges
 * again and takes off (`live/mailRowsRead.js`). A chat, thread or note the reader may not see answers `found: false` (`search`'s `found` is a list),
 * as one that is not there does. `{ served: false }` while the rows are off or for an ask this build does not know.
 *
 * What keeps each read about a page long, whatever the size of the mail: every list is walked off an index that is
 * already in the order it is shown (`walk.js`), and an open thread is found by its state and the last day, never by
 * reading what closed (`openWalks`).
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import { isOwnThread } from "../../mail/ownMail.js";
import { MAIL_ROW_TABLES as T, SEEN_ALL } from "./schema.js";
import { all, cursorOf, merged, nextOf, pageOf, shareOf, walk } from "./walk.js";
import { mailReader, peopleOf } from "./reader.js";
import { countAsks, overdueIn, readAsks } from "./asks.js";
import { readSearch } from "./search.js";
import { noteAt, readNew } from "./fresh.js";
import { spoken } from "./words.js";

const { alsoOf } = mail;
const { AUTO_CLOSE_MS } = mailThreads;

export const MAIL_ROW_ASKS = Object.freeze(["chats", "threads", "thread", "asks", "search", "new"]);
/** How many of a chat's newest threads are looked at for one this person has not read. */
const UNREAD_LOOK = 5;

const text = (value) => typeof value === "string" && value !== "" && value.length <= 512;
const list = (values) => JSON.stringify([...values]);
export const NOT_FOUND = Object.freeze({ served: true, found: false });
export const BAD_ASK = Object.freeze({ served: true, error: "invalid_request" });

/** What every read works from, made once an ask: the reader, what they may see, and the names and notes used. */
function contextOf(store, fields, judge, now) {
  const { sql } = store;
  const visible = store.mailRows.visible(judge);
  const reader = mailReader(store, fields, judge);
  const named = peopleOf(reader);
  const notes = {};
  return {
    sql,
    store,
    judge,
    now,
    /** The one note a read by path is about (`noteAt`). */
    note: null,
    reader,
    people: named.people,
    id: named.id,
    notes,
    /** Whether the reader may see a row: its live note, and the archive copy its words moved to. */
    sees: (row) => visible.sees(row.note_id) && (row.archived === null || row.archived === undefined || visible.sees(row.archived)),
    /** A note this answer shows something of, with its path. */
    uses(noteId) {
      if (!Object.hasOwn(notes, noteId)) notes[noteId] = store.rows.byNoteId(noteId)?.path ?? null;
      return notes[noteId];
    },
    /** What an answer draws on, live note and archive copy both. */
    draws(row) {
      this.uses(row.note_id);
      if (typeof row.archived === "string") this.uses(row.archived);
    },
    stands: (row) => standing(row, now),
    seen: seenBy(sql, reader.person),
  };
}

/** When this person last saw a thread, or null where nothing is known (then nothing is called unread); `known` is whether they have ever marked everything read. */
function seenBy(sql, person) {
  if (person === null) return Object.assign(() => null, { known: false });
  const at = (thread) => all(sql.exec(`SELECT seen_at FROM ${T.seen} WHERE who = ? AND thread = ?`, person, thread))[0]?.seen_at ?? null;
  const everything = at(SEEN_ALL);
  const seen = (thread) => {
    const one = at(thread);
    return one === null ? everything : everything === null ? one : Math.max(one, everything);
  };
  return Object.assign(seen, { known: everything !== null });
}

function unreadOf(ctx, row) {
  if (ctx.reader.isMe(row.last_from)) return false;
  const seen = ctx.seen(row.id);
  return seen !== null && row.last_at > seen;
}

/** How a thread stands now: a quiet one is closed from `closes_at` on, though its row still says how it was left. */
export function standing(row, now) {
  if (row.state === "closed" || !Number.isSafeInteger(row.closes_at) || row.closes_at > now) {
    return { state: row.state, waiting_on: row.waiting_on, since: row.since, closed_by: row.closed_by, reason: row.reason };
  }
  return { state: "closed", waiting_on: null, since: row.closes_at, closed_by: null, reason: row.state === "waiting" ? "archived: an untitled ask from before threads, quiet a day" : "no new message for 24 hours" };
}

const THREAD = "id, note_id, chat, topic, opened_by, state, waiting_on, since, closes_at, last_at, last_from, excerpt, count, closed_by, reason, archived";

/**
 * One note's threads, open or closed as of `now`, as index walks newest first. An open or answered thread closes a day
 * after its last message, so the open ones are the last day's and the rest are closed; both are ranges of one index.
 */
function threadWalks(ctx, noteId, closed, from, batch) {
  const day = ctx.now - AUTO_CLOSE_MS;
  const read = (where, ...binds) =>
    walk(
      (cursor, limit) =>
        all(ctx.sql.exec(`SELECT ${THREAD}, last_at AS at FROM ${T.threads} WHERE note_id = ? AND ${where} AND (last_at, id) < (?, ?) ORDER BY last_at DESC, id DESC LIMIT ?`, noteId, ...binds, cursor.at, cursor.id, limit)),
      from,
      batch,
    );
  const quiet = closed ? "<=" : ">";
  return [
    ...(closed ? [read("state = 'closed'")] : []),
    read(closed ? "state = 'waiting' AND closes_at <= ?" : "state = 'waiting' AND (closes_at IS NULL OR closes_at > ?)", ctx.now),
    read(`state = 'answered' AND last_at ${quiet} ?`, day),
    read(`state = 'open' AND last_at ${quiet} ?`, day),
  ];
}

/** How many of a note's threads are closed now, as this reader may see them. */
function closedCount(ctx, note) {
  const day = ctx.now - AUTO_CLOSE_MS;
  const count = (where, ...binds) => all(ctx.sql.exec(`SELECT COUNT(*) AS n FROM ${T.threads} WHERE note_id = ? AND ${where}`, note.note_id, ...binds))[0].n;
  const open = count("state = 'waiting' AND (closes_at IS NULL OR closes_at > ?)", ctx.now) + count("state = 'answered' AND last_at > ?", day) + count("state = 'open' AND last_at > ?", day);
  // Threads whose words moved to a copy this reader may not see are not theirs to count.
  let hidden = 0;
  for (let copy = ""; ; ) {
    copy = all(ctx.sql.exec(`SELECT archived FROM ${T.threads} WHERE note_id = ? AND archived > ? ORDER BY archived LIMIT 1`, note.note_id, copy))[0]?.archived;
    if (copy === undefined) break;
    if (!ctx.sees({ note_id: note.note_id, archived: copy })) hidden += count("archived = ?", copy);
  }
  return Math.max(0, note.threads - open - hidden);
}

/** A chat's notes this reader may see, newest first; [] for a chat that is not there or not theirs to see. */
function chatNotes(ctx, chat) {
  return all(ctx.sql.exec(`SELECT note_id, chat, last_at, threads FROM ${T.notes} WHERE chat = ?`, chat))
    .filter((note) => ctx.sees(note))
    .sort((a, b) => b.last_at - a.last_at || (a.note_id < b.note_id ? 1 : -1));
}

const sidesOf = (ctx, noteId) => all(ctx.sql.exec(`SELECT side FROM ${T.sides} WHERE note_id = ?`, noteId)).map((row) => row.side);

/** Who a chat is with: its sides less the reader, a bot and the position it holds as one. */
function withOf(ctx, notes) {
  const ids = new Set();
  for (const note of notes) for (const side of sidesOf(ctx, note.note_id)) if (!ctx.reader.isMe(side)) ids.add(ctx.reader.idOf(side));
  ids.delete("everyone");
  for (const id of [...ids]) {
    const seat = ctx.reader.seatFor(id);
    if (seat !== null && seat.id !== id && ids.has(seat.id)) ids.delete(id);
  }
  return [...ids].filter((id) => id !== null).sort();
}

function chatOf(ctx, chat, notes) {
  const { sql, now, reader } = ctx;
  const ids = list(notes.map((note) => note.note_id));
  const mine = all(
    sql.exec(
      `SELECT COUNT(*) AS n, MIN(waiting_on) AS who FROM ${T.threads} WHERE state = 'waiting' AND waiting_on IN (SELECT value FROM json_each(?)) AND note_id IN (SELECT value FROM json_each(?)) AND (closes_at IS NULL OR closes_at > ?)`,
      list(reader.forms), ids, now,
    ),
  )[0];
  // Whom it waits on when it isn't the reader: the newest waiting thread's.
  let other = null;
  if (mine.n === 0) {
    for (const note of notes) {
      other = all(sql.exec(`SELECT waiting_on FROM ${T.threads} WHERE note_id = ? AND state = 'waiting' AND (closes_at IS NULL OR closes_at > ?) ORDER BY last_at DESC, id DESC LIMIT 1`, note.note_id, now))[0]?.waiting_on ?? null;
      if (other !== null) break;
    }
  }
  let unread = false;
  if (reader.person !== null) {
    const newest = all(sql.exec(`SELECT id, note_id, archived, last_at, last_from FROM ${T.threads} WHERE chat = ? ORDER BY last_at DESC, id DESC LIMIT ?`, chat, UNREAD_LOOK));
    unread = newest.some((row) => ctx.sees(row) && unreadOf(ctx, row));
  }
  const sides = withOf(ctx, notes);
  const direct = sides.some((id) => reader.directs.has(reader.seatFor(id)?.id));
  return {
    chat,
    with: sides.map((id) => reader.describe(ctx.id(id))),
    section: direct ? "directs" : "others",
    last_at: notes[0].last_at,
    waiting_on_you: mine.n,
    waiting: mine.n > 0 ? "you" : other === null ? null : "other",
    waiting_on: ctx.id(mine.n > 0 ? mine.who : other),
    overdue: overdueIn(sql, ids, now),
    unread,
  };
}

/**
 * Inbox: the chats where a side is the reader or a position they hold. Team: every other chat they may see. A chat may
 * span several notes and is shown once, at its newest: each note asks whether a newer one already spoke for the chat,
 * so a chat never comes twice, on one page or across two.
 */
function readChats(ctx, { view, next }) {
  if (view !== "inbox" && view !== "team") return BAD_ASK;
  const from = cursorOf(next);
  if (from === null) return BAD_ASK;
  const { sql, reader } = ctx;
  const rows =
    view === "team"
      ? walk((cursor, limit) => all(sql.exec(`SELECT note_id, chat, last_at, last_at AS at, note_id AS id FROM ${T.notes} WHERE (last_at, note_id) < (?, ?) ORDER BY last_at DESC, note_id DESC LIMIT ?`, cursor.at, cursor.id, limit)), from)
      : merged(
          reader.forms.map((side) =>
            walk((cursor, limit) => all(sql.exec(`SELECT note_id, last_at AS at, note_id AS id FROM ${T.sides} WHERE side = ? AND (last_at, note_id) < (?, ?) ORDER BY last_at DESC, note_id DESC LIMIT ?`, side, cursor.at, cursor.id, limit)), from, shareOf(2)),
          ),
        );
  const isMine = (note) => sidesOf(ctx, note.note_id).some((side) => reader.isMe(side));
  let before = null;
  const { items, last, more } = pageOf(rows, (row) => {
    // Two of the reader's names on one note come one after the other.
    if (row.id === before) return null;
    before = row.id;
    if (!ctx.sees(row)) return null;
    const chat = row.chat ?? all(sql.exec(`SELECT chat FROM ${T.notes} WHERE note_id = ?`, row.note_id))[0]?.chat;
    if (chat === undefined) return null;
    const notes = chatNotes(ctx, chat);
    const own = notes.filter(isMine);
    if (view === "team" ? own.length > 0 : own.length === 0) return null;
    const speaks = view === "team" ? notes[0] : own[0];
    return speaks?.note_id === row.note_id ? { chat, notes } : null;
  });
  return {
    chats: items.map(({ chat, notes }) => {
      for (const note of notes) ctx.uses(note.note_id);
      return chatOf(ctx, chat, notes);
    }),
    // Nothing is known of what this person has read: the page marks everything read once, so only later mail is new.
    first: ctx.reader.person !== null && !ctx.seen.known,
    next: more ? nextOf(last.at, last.id) : null,
  };
}

/**
 * Whether this reader may close a thread: it is still open and it is their own mail, by the rule a close itself is held
 * to (`mail/ownMail.js`, over every name on the thread's lines). Only one thread's own lines are ever read for it.
 */
function mayClose(ctx, row, state) {
  if (state === "closed") return false;
  const own = (names) => isOwnThread({ chat: row.chat, names }, ctx.reader.forms);
  if (own([row.opened_by, row.waiting_on])) return true;
  const lines = all(ctx.sql.exec(`SELECT sender, recipient, CASE WHEN text LIKE '%[also: %' THEN text END AS text FROM ${T.messages} WHERE thread = ?`, row.id));
  return own(lines.flatMap((line) => [line.sender, line.recipient, ...(line.text === null ? [] : alsoOf(line.text, line.recipient))]));
}

function threadOf(ctx, row) {
  ctx.draws(row);
  const stands = standing(row, ctx.now);
  return {
    thread: row.id,
    topic: row.topic,
    opened_by: ctx.id(row.opened_by),
    ...stands,
    waiting_on: ctx.id(stands.waiting_on),
    closed_by: ctx.id(stands.closed_by),
    last_at: row.last_at,
    last_from: ctx.id(row.last_from),
    last_app: all(ctx.sql.exec(`SELECT app FROM ${T.messages} WHERE thread = ? ORDER BY seq DESC LIMIT 1`, row.id))[0]?.app ?? null,
    excerpt: row.excerpt,
    count: row.count,
    unread: unreadOf(ctx, row),
  };
}

function readThreads(ctx, { chat, closed, next }) {
  const from = cursorOf(next);
  if ((ctx.note === null && !text(chat)) || from === null || (closed !== undefined && typeof closed !== "boolean")) return BAD_ASK;
  const notes = ctx.note === null ? chatNotes(ctx, chat) : [ctx.note];
  if (notes.length === 0) return NOT_FOUND;
  const batch = shareOf(notes.length * (closed ? 4 : 3));
  const rows = merged(notes.flatMap((note) => threadWalks(ctx, note.note_id, closed === true, from, batch)));
  const { items, last, more } = pageOf(rows, (row) => (ctx.sees(row) ? row : null));
  for (const note of notes) ctx.uses(note.note_id);
  return {
    threads: items.map((row) => threadOf(ctx, row)),
    closed_count: notes.reduce((sum, note) => sum + closedCount(ctx, note), 0),
    next: more ? nextOf(last.at, last.id) : null,
  };
}

function readThread(ctx, { thread, next }) {
  const from = cursorOf(next);
  if (!text(thread) || from === null) return BAD_ASK;
  // Named inside its note (`{ path, thread: "t_…" }`, a bot's way), or by its own id.
  const id = ctx.note === null ? thread : `${ctx.note.note_id}:${thread}`;
  const row = all(ctx.sql.exec(`SELECT ${THREAD} FROM ${T.threads} WHERE id = ?`, id))[0];
  if (row === undefined || !ctx.sees(row)) return NOT_FOUND;
  const rows = walk(
    (cursor, limit) => all(ctx.sql.exec(`SELECT seq AS at, id, note_id, archived, at AS sent, sender, recipient, kind, reply_to, text, app, used FROM ${T.messages} WHERE thread = ? AND seq < ? ORDER BY seq DESC LIMIT ?`, id, cursor.at, limit)),
    from,
  );
  const { items, last, more } = pageOf(rows, (message) => (ctx.sees(message) ? message : null));
  const shown = threadOf(ctx, row);
  return {
    thread: { ...shown, chat: row.chat, note: ctx.uses(row.note_id), may_close: mayClose(ctx, row, shown.state) },
    messages: items.map((message) => {
      ctx.draws(message);
      return { message: message.id, at: message.sent, from: ctx.id(message.sender), to: ctx.id(message.recipient), kind: message.kind, text: spoken(message.text), reply_to: message.reply_to, app: message.app, used: message.used };
    }),
    next: more ? nextOf(last.at, "") : null,
  };
}

const READS = { chats: readChats, threads: readThreads, thread: readThread, asks: readAsks, search: readSearch, new: readNew };

/** One ask, for the reader `judge` was made for. `fields` carries who they are from the session (`reader.js`). */
export function serveMailRowAsk(store, fields, judge, { now = Date.now() } = {}) {
  if (!store?.mailRows || !store.sql || !judge || !MAIL_ROW_ASKS.includes(fields?.ask)) return { served: false };
  const ctx = contextOf(store, fields, judge, now);
  // A read of one note by its path is a bot's, and has the note itself to fall back on: it is answered only from rows
  // made from the note as it is now. A note that is not there and one held back both fall back, and are refused there.
  if (fields.path !== undefined) {
    if (typeof fields.path !== "string") return BAD_ASK;
    ctx.note = noteAt(ctx, fields.path);
    if (ctx.note === null) return { served: false };
  }
  const answer = READS[fields.ask](ctx, fields);
  if (answer === BAD_ASK || answer === NOT_FOUND || answer.error !== undefined) return answer;
  return { served: true, ...answer, people: ctx.people, me: ctx.reader.me, notes: { ...ctx.notes, ...Object.fromEntries([...ctx.reader.titled].map((path) => [path, path])) } };
}

/**
 * How many asks wait, for the number on the Asks circle and the live update's `{ t: "asks" }` frame: counted one
 * way, here. `{ you, directs, team }` for the judged reader; `who` is `{ userId, grantId?, handles? }`, theirs from
 * the session as `ask`'s is. Nobody named owes nothing.
 */
export function askCounts(store, judge, who = {}, { now = Date.now() } = {}) {
  if (!store?.sql || !judge) return { you: 0, directs: 0, team: 0 };
  return countAsks(contextOf(store, who, judge, now));
}
