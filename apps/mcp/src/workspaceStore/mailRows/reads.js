/**
 * Agent Mail's reads (SUPA-292, "Load mail fast for the page and bots"): chats, threads, one thread, asks and
 * search, each at most `PAGE` items and a `next` (`schema.js`), each filtered by `visibleNotes` before anything is
 * counted (`seams.js`).
 *
 *   ws.mailrows.ask { ask, …, next? } → { served, …, people, notes, next }
 *     chats   { view: "inbox" | "team" }  → { chats, first, pinned? } one row a chat, newest first (`chats.js`)
 *     threads { chat | path, closed? }    → { threads, closed_count } open ones, or closed ones
 *     threads { chats: [up to 10], closed? } → { chats }          each chat's first page of threads, in one ask
 *     thread  { thread } or { path, thread: "t_…" } → { thread, messages }   messages newest first
 *     chat    { at: path }                → { chat, note_id, note, title, with }   the chat a note's mail is shown in
 *     new     { path, name, since }       → { joined, etag, … }       a bot's new mail in one note (`fresh.js`)
 *     asks    {}                          → { you, directs, team, counts }   (`asks.js`)
 *     closed  {}                          → { closed }   what others closed for the reader (`closedAsks.js`)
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
import { MAIL_ROW_TABLES as T, SEEN_ALL } from "./schema.js";
import { all, cursorOf, merged, nextOf, pageOf, shareOf, walk } from "./walk.js";
import { mailReader, peopleOf } from "./reader.js";
import { pinnedRows, readChats, rowOfChat } from "./chats.js";
import { chatNamed, chatNotes, headOf, readNotes, readSides } from "./chatSides.js";
import { countAsks, putAsksOff, readAsks } from "./asks.js";
import { readTimes } from "./botReads.js";
import { newCloses, readClosed } from "./closedAsks.js";
import { readSearch, searchable, threadsWith } from "./search.js";
import { noteAt, readNew } from "./fresh.js";
import { pin, sectionName, unpin } from "./pins.js";
import { progressOf } from "./progress.js";
import { asideThreads, isAside, setAside } from "./later.js";
import { mutedBy, setMuted } from "./mute.js";
import { keptUnread } from "./seen.js";
import { seatOf } from "../positionMail.js";
import { passedTo } from "./texMail.js";
import { spoken } from "./words.js";

const { AUTO_CLOSE_MS } = mailThreads;
const { answerOf } = mail;

export const MAIL_ROW_ASKS = Object.freeze(["chats", "threads", "thread", "asks", "closed", "search", "chat", "new"]);

const text = (value) => typeof value === "string" && value !== "" && value.length <= 512;
export const NOT_FOUND = Object.freeze({ served: true, found: false });
export const BAD_ASK = Object.freeze({ served: true, error: "invalid_request" });

/** `make(key)` once for each key. For one ask only: it runs without a pause, so nothing it reads can change under it. */
function once(make) {
  const kept = new Map();
  return (key) => {
    if (!kept.has(key)) kept.set(key, make(key));
    return kept.get(key);
  };
}

/** What every read works from, made once an ask: the reader, what they may see, and the names and notes used. */
function contextOf(whole, fields, judge, now) {
  const { sql } = whole;
  // A page of chats asks about the same few hundred notes many times over: each note's row is found once.
  const store = { ...whole, rows: { ...whole.rows, byNoteId: once((noteId) => whole.rows.byNoteId(noteId)) } };
  const visible = store.mailRows.visible(judge, store.rows.byNoteId);
  const reader = mailReader(store, fields, judge);
  whole.mailBots ??= store.mailBots;
  const named = peopleOf(reader);
  const notes = {};
  const ctx = {
    sql,
    store,
    judge,
    now,
    /** The one note a read by path is about (`noteAt`). */
    note: null,
    reader,
    people: named.people,
    id: named.id,
    /** Each chat's title and sides, once said (`chatSides.js`). */
    heads: new Map(),
    /** Each note's comments, by who wrote them, once read (`asks.js`). */
    comments: new Map(),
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
    /** Whether this person has not read a thread. */
    unread(row) {
      return unreadOf(this, row);
    },
  };
  let muted;
  /** What the reader muted (`mute.js`), read once and only where it is asked. */
  ctx.muted = () => (muted ??= mutedBy(ctx));
  let asides;
  /** The threads the reader put aside (`later.js`), for the page alone: what an assistant or a bot lists of the same person's has them as before. */
  ctx.asides = () => (asides ??= asideThreads(sql, ctx.withAsides === true ? reader.person : null, now));
  /** A chat's notes, and a note's sides, as `chatSides.js` finds them. */
  ctx.notesOf = once((chat) => readNotes(ctx, chat));
  ctx.passedTo = once((noteId) => passedTo(ctx, noteId));
  ctx.sidesOf = once((noteId) => readSides(ctx, noteId));
  return ctx;
}

/** When this person last saw a thread, or null where nothing is known (then nothing is called unread); `known` is whether they have ever marked everything read. */
function seenBy(sql, person) {
  if (person === null) return Object.assign(() => null, { known: false, everything: null, kept: new Set() });
  const at = (thread) => all(sql.exec(`SELECT seen_at FROM ${T.seen} WHERE who = ? AND thread = ?`, person, thread))[0]?.seen_at ?? null;
  const everything = at(SEEN_ALL);
  const seen = (thread) => {
    const one = at(thread);
    return one === null ? everything : everything === null ? one : Math.max(one, everything);
  };
  return Object.assign(seen, { known: everything !== null, everything, kept: new Set(keptUnread(sql, person)) });
}

function unreadOf(ctx, row) {
  const aside = ctx.asides().get(row.id);
  if (aside?.archived === true) return false;
  if (aside?.due === true) return true;
  // Marked unread by the person themselves, until they read it.
  if (ctx.seen.kept.has(row.id)) return true;
  // Read already, with everything up to then: the common case, and nothing is looked up for it.
  if (ctx.seen.everything !== null && row.last_at <= ctx.seen.everything) return false;
  if (ctx.reader.isMe(row.last_from)) return false;
  const seen = ctx.seen(row.id);
  if (seen === null || row.last_at <= seen) return false;
  const { threads, chats } = ctx.muted();
  return !threads.has(row.id) && !(chats.size > 0 && chats.has(ctx.reader.chats.of(row.note_id, row.chat)));
}

/** How a thread stands now: a quiet one is closed from `closes_at` on, though its row still says how it was left. */
export function standing(row, now) {
  if (row.state === "closed" || !Number.isSafeInteger(row.closes_at) || row.closes_at > now) {
    return { state: row.state, waiting_on: row.waiting_on, since: row.since, closed_by: row.closed_by, reason: row.reason };
  }
  return { state: "closed", waiting_on: null, since: row.closes_at, closed_by: null, reason: row.state === "waiting" ? "archived: an untitled ask from before threads, quiet a day" : "no new message for 24 hours" };
}

/**
 * How a thread stands for this reader: one they put off has not gone quiet, so it is there when its time comes, and one
 * they archived is with the done ones (`shelved`) though it is open for everybody else.
 */
function standsFor(ctx, row) {
  const stands = standing(row, ctx.now);
  const aside = ctx.asides().get(row.id);
  if (aside === undefined) return { stands, shelved: stands.state === "closed" };
  if (aside.archived) return { stands, shelved: true };
  const open = standing({ ...row, closes_at: null }, ctx.now);
  // One gone quiet long enough was moved to an archive note (`tidy.js`), where every row is closed.
  return { stands: open.state === "closed" ? { ...open, state: "open", reason: null } : open, shelved: false };
}

/** The threads of one note that are not where time alone has them: archived ones still open, and put off ones gone quiet. */
const movedIn = (ctx, noteId) => [...ctx.asides().values()].filter(({ row, archived }) => row.note_id === noteId && archived === (ctx.stands(row).state !== "closed"));

const THREAD = "id, note_id, chat, topic, opened_by, state, waiting_on, since, closes_at, last_at, last_from, excerpt, count, closed_by, reason, archived, answer";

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
  if (note.only !== undefined) return all(ctx.sql.exec(`SELECT ${THREAD} FROM ${T.threads} WHERE id IN (SELECT value FROM json_each(?))`, JSON.stringify([...note.only]))).filter((row) => ctx.sees(row) && standsFor(ctx, row).shelved).length;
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
  const moved = movedIn(ctx, note.note_id).filter(({ row }) => ctx.sees(row)).reduce((sum, { archived }) => sum + (archived ? 1 : -1), 0);
  return Math.max(0, note.threads - open - hidden + moved);
}

/**
 * How the reader may end a thread (SUPA-493): accept the answer they were sent, take back an ask of theirs nobody has
 * answered, or say they can't do what waits on them. "done" is a thread nobody owes anything in, which anyone may put
 * away. Null for one that is closed, or between others.
 */
function endsFor(ctx, row, { state, waiting_on }) {
  if (state === "closed") return null;
  if (state !== "waiting") return "done";
  if (ctx.reader.isMe(waiting_on)) return row.answer ? "accept" : "cant";
  if (row.answer) return null;
  const asked = all(ctx.sql.exec(`SELECT sender FROM ${T.messages} WHERE thread = ? AND kind = 'ask' ORDER BY recipient = ? DESC, seq DESC LIMIT 1`, row.id, waiting_on))[0];
  return ctx.reader.isMe(asked?.sender ?? row.opened_by) ? "take_back" : null;
}

function threadOf(ctx, row) {
  ctx.draws(row);
  const { stands } = standsFor(ctx, row);
  const aside = ctx.asides().get(row.id);
  return {
    thread: row.id,
    note: ctx.uses(row.note_id),
    topic: row.topic,
    opened_by: ctx.id(row.opened_by),
    ...stands,
    waiting_on: ctx.id(stands.waiting_on),
    ...progressOf(ctx, row.id, stands.waiting_on),
    closed_by: ctx.id(stands.closed_by),
    // One the tidy job moved to an archive note is there for its reminder alone: nothing is left to end in it.
    ends: row.state === "closed" ? null : endsFor(ctx, row, stands),
    // An Answer whoever it waits on may accept, or ask again (SUPA-493).
    ...(row.answer && stands.state === "waiting" ? { answer: row.answer } : {}),
    last_at: row.last_at,
    last_from: ctx.id(row.last_from),
    last_app: all(ctx.sql.exec(`SELECT app FROM ${T.messages} WHERE thread = ? ORDER BY seq DESC LIMIT 1`, row.id))[0]?.app ?? null,
    excerpt: row.excerpt,
    count: row.count,
    unread: ctx.unread(row),
    ...(ctx.muted().threads.has(row.id) ? { muted: true } : {}),
    // Put aside by the reader alone: until somebody writes, or until then.
    ...(aside?.archived === true && stands.state !== "closed" ? { archived: true } : {}),
    ...(aside !== undefined && !aside.archived && !aside.due ? { back_at: aside.until } : {}),
  };
}

/** The most chats one ask for threads may name: what the page fetches ahead on opening, at a page of threads each. */
export const MAX_CHATS = 10;

/**
 * The first page of threads of several chats at once, each entry as that chat's own ask answers it. A chat the reader may
 * not see and one that is not there are the same `found: false`, and refuse nothing of the others.
 */
function readChatsThreads(ctx, { chat, chats, closed, next }) {
  if (ctx.note !== null || chat !== undefined || next !== undefined) return BAD_ASK;
  if (!Array.isArray(chats) || chats.length === 0 || chats.length > MAX_CHATS || !chats.every(text)) return BAD_ASK;
  const answers = [...new Set(chats)].map((each) => [each, readThreads(ctx, { chat: each, closed })]);
  if (answers.some(([, answer]) => answer === BAD_ASK)) return BAD_ASK;
  return { chats: answers.map(([each, answer]) => (answer === NOT_FOUND ? { chat: each, found: false } : { chat: each, ...answer })) };
}

/** One note's threads among these, newest first, open and closed alike. */
const threadsNamed = (ctx, ids, from) => walk((cursor, limit) => all(ctx.sql.exec(`SELECT ${THREAD}, last_at AS at FROM ${T.threads} WHERE id IN (SELECT value FROM json_each(?)) AND (last_at, id) < (?, ?) ORDER BY last_at DESC, id DESC LIMIT ?`, ids, cursor.at, cursor.id, limit)), from);

/** `q`: only the threads whose topic or messages hold those words, as search finds them. */
function readThreads(ctx, { chat, chats, closed, q, next }) {
  if (chats !== undefined) return q !== undefined ? BAD_ASK : readChatsThreads(ctx, { chat, chats, closed, next });
  const from = cursorOf(next);
  if ((ctx.note === null && !text(chat)) || from === null || (closed !== undefined && typeof closed !== "boolean") || (q !== undefined && !searchable(q))) return BAD_ASK;
  const notes = ctx.note === null ? chatNotes(ctx, chatNamed(ctx, chat)) : [ctx.note];
  if (notes.length === 0) return NOT_FOUND;
  const batch = shareOf(notes.length * (closed ? 4 : 3));
  // Those the reader's own hand has on this side, which the walks have on the other.
  const moved = notes.flatMap((note) => movedIn(ctx, note.note_id)).filter(({ archived }) => archived === (closed === true)).map(({ row }) => row.id);
  const rows = q !== undefined
    ? merged(notes.map((note) => threadsNamed(ctx, JSON.stringify(threadsWith(ctx, note.note_id, q)), from)))
    : merged([...notes.flatMap((note) => threadWalks(ctx, note.note_id, closed === true, from, batch)), ...(moved.length === 0 ? [] : [threadsNamed(ctx, JSON.stringify(moved), from)])]);
  const meant = (row) => standsFor(ctx, row).shelved === (closed === true);
  const only = new Map(notes.filter((note) => note.only !== undefined).map((note) => [note.note_id, note.only]));
  const { items, last, more } = pageOf(rows, (row) => (meant(row) && ctx.sees(row) && only.get(row.note_id)?.has(row.id) !== false ? row : null));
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
  const chat = ctx.reader.chats.of(row.note_id, row.chat);
  // The first page only: an older page can't tell which of its messages a mark is about.
  const read = next === undefined ? readTimes(ctx.sql, id, items, (name) => ctx.reader.botAt(name)) : new Map();
  return {
    // Whether the reader may also edit the note is the gateway's to say (`live/mailNotesRoute.js`).
    thread: { ...shown, chat, note: ctx.uses(row.note_id), ...headOf(ctx, chat), may_close: shown.state !== "closed" && row.state !== "closed" },
    messages: items.map((message) => {
      ctx.draws(message);
      return { message: message.id, at: message.sent, from: ctx.id(message.sender), to: ctx.id(message.recipient), kind: message.kind, ...(message.kind === "reply" && answerOf(message.text) !== null ? { answer: answerOf(message.text) } : {}), text: spoken(message.text), reply_to: message.reply_to, app: message.app, used: message.used, ...(read.has(message.id) ? { read_at: read.get(message.id) } : {}) };
    }),
    next: more ? nextOf(last.at, "") : null,
  };
}

/** The asks' counts, with how many closes the reader has not seen beside them where there are any. */
const withCloses = (ctx, counts) => {
  const fresh = newCloses(ctx);
  return fresh > 0 ? { ...counts, closed_new: fresh } : counts;
};
function readAsksCounted(ctx, fields) {
  const answer = readAsks(ctx, fields);
  return answer.error === undefined ? { ...answer, counts: withCloses(ctx, answer.counts) } : answer;
}

/**
 * The chat one note's mail is shown in, for an address that names the note (`context.lc/mail/…`). A note that isn't there,
 * one held back from this reader and one with no mail in it are the same answer.
 */
function readChat(ctx, { at }) {
  if (!text(at)) return BAD_ASK;
  const noteId = ctx.store.rows.byPath?.(at)?.noteId;
  if (typeof noteId !== "string" || !ctx.sees({ note_id: noteId })) return NOT_FOUND;
  const row = all(ctx.sql.exec(`SELECT chat FROM ${T.notes} WHERE note_id = ?`, noteId))[0];
  if (row === undefined) return NOT_FOUND;
  const chat = ctx.reader.chats.of(noteId, row.chat);
  return { chat, note_id: noteId, note: ctx.uses(noteId), ...headOf(ctx, chat) };
}

const READS = { chats: readChats, threads: readThreads, thread: readThread, asks: readAsksCounted, closed: readClosed, search: readSearch, chat: readChat, new: readNew };

/**
 * One ask, for the reader `judge` was made for. `fields` carries who they are from the session (`reader.js`). `walk`: an
 * empty object handed with every page of one list, by a caller that reads them all for one reader without waiting between.
 */
export function serveMailRowAsk(store, fields, judge, { now = Date.now(), leftFirst = false, withTex = false, walk = null } = {}) {
  if (!store?.mailRows || !store.sql || !judge || !MAIL_ROW_ASKS.includes(fields?.ask)) return { served: false };
  const ctx = contextOf(store, fields, judge, now);
  ctx.leftFirst = leftFirst;
  ctx.page = leftFirst;
  ctx.withAsides = fields.page === true;
  ctx.withTex = withTex;
  ctx.walk = walk;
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
  const ctx = contextOf(store, who, judge, now);
  ctx.page = true;
  ctx.withAsides = true;
  return withCloses(ctx, countAsks(ctx));
}

/**
 * `ws.mailrows.mute { thread | chat, on }`: one topic or one chat muted for this person, or heard again (`mute.js`).
 * `{ served, ok: true }`, or `{ served, ok: false }` for one that is missing or that they may not see, alike.
 */
export function serveMailMute(store, fields, judge, { now = Date.now() } = {}) {
  if (!store?.mailRows || !store.sql) return { served: false };
  const { thread, chat, on, userId, audience, handles } = fields;
  const refused = { served: true, ok: false };
  if (audience !== "member" || (judge?.clearance ?? null) === null || typeof on !== "boolean") return refused;
  if ((thread === undefined) === (chat === undefined) || !text(thread ?? chat)) return refused;
  const ctx = contextOf(store, { userId, handles }, judge, now);
  const { person } = ctx.reader;
  if (person === null) return refused;
  if (thread !== undefined) {
    const row = all(ctx.sql.exec(`SELECT note_id, chat, archived FROM ${T.threads} WHERE id = ?`, thread))[0];
    if (row === undefined || !ctx.sees(row)) return refused;
    if (setMuted(ctx, { thread }, on, now)) store.mailRows.changes.changed({ note_id: row.note_id, chat: row.chat, threads: [thread], at: now, what: "seen", person });
    return { served: true, ok: true };
  }
  const meant = chatMeant(ctx, chat);
  // One they can no longer open can still be heard again, by the key it was muted by.
  if (meant === null && on) return refused;
  if (setMuted(ctx, { chat: meant ?? chat }, on, now)) store.mailRows.changes.changed({ what: "pins", person });
  return { served: true, ok: true };
}

/** Whole threads put aside for one person, whoever they wait on. All must be open and theirs to see, or nothing is changed. */
function putThreadsAside(store, ctx, { threads, until, shown }) {
  const { person } = ctx.reader;
  if (person === null || !isAside({ threads, until, shown }, ctx.now)) return { served: true, ok: false, error: "invalid" };
  ctx.withAsides = true;
  const rows = threads.map((thread) => all(ctx.sql.exec(`SELECT ${THREAD} FROM ${T.threads} WHERE id = ?`, thread))[0]);
  const may = (row) => row !== undefined && ctx.sees(row) && (until === null || ctx.asides().has(row.id) || ctx.stands(row).state !== "closed");
  if (!rows.every(may)) return { served: true, ok: false, error: "not_found" };
  // Their own message is not one they have not seen: a reply just sent may not be on the page's rows yet.
  const unseen = (row, at) => all(ctx.sql.exec(`SELECT DISTINCT sender FROM ${T.messages} WHERE thread = ? AND at > ?`, row.id, at)).some(({ sender }) => !ctx.reader.isMe(sender));
  setAside(ctx.sql, person, rows, until, ctx.now, shown?.map((at, index) => (unseen(rows[index], at) ? at : Infinity)));
  for (const row of rows) store.mailRows.changes.changed({ note_id: row.note_id, chat: row.chat, threads: [row.id], at: ctx.now, what: "seen", person });
  return { served: true, ok: true };
}

/** `ws.mailrows.later`: a person's own asks, or whole threads, put off or brought back (`later.js`). */
export function serveMailLater(store, fields, judge, { now = Date.now() } = {}) {
  if (!store?.mailRows || !store.sql) return { served: false };
  const { asks, threads, until, shown, userId, handles, audience } = fields;
  if (audience !== "member" || (judge?.clearance ?? null) === null) return { served: true, ok: false, error: "invalid" };
  if ((asks === undefined) === (threads === undefined)) return { served: true, ok: false, error: "invalid" };
  const ctx = contextOf(store, { userId, handles }, judge, now);
  const done = threads === undefined ? putAsksOff(ctx, { asks, until }) : putThreadsAside(store, ctx, { threads, until, shown });
  if (done.ok) store.mailRows.changes.changed({ what: "asks" });
  return done;
}

/**
 * The chat somebody means: its own key, a mail note's path, or who it is with, a position, a person's `@handle` or a
 * bot's mail name. Null for none this reader can see.
 */
function chatMeant(ctx, said) {
  const { reader } = ctx;
  const shown = (chat) => (chat !== null && rowOfChat(ctx, chat) !== null ? chat : null);
  const key = shown(chatNamed(ctx, said));
  if (key !== null) return key;
  if (said.includes("/")) {
    const at = readChat(ctx, { at: said });
    return at === NOT_FOUND || at === BAD_ASK ? null : at.chat;
  }
  const seat = seatOf(reader.seats, said.replace(/^role:/, "")) ?? reader.seats.find((each) => said.startsWith("@") && each.tex !== true && reader.describe(each.id).name === said) ?? reader.seatFor(said);
  if (!seat) return null;
  const own = reader.yours.get(seat.id)?.own ?? reader.seats.find((each) => reader.mine.has(each.id) && each.tex !== true)?.id;
  return own === undefined ? null : shown(reader.chats.between(own, seat.id));
}

/**
 * `ws.mailrows.pin { op, chat?, section? }`: a person's pinned chats and sections (`pins.js`), listed, or changed and then listed:
 * `{ served, ok: true, pinned, people, me, notes }`, or `{ served, ok: false, error }`, "invalid", "not_found" or "full".
 * Whose they are is the account the gateway judged the call by: a bot on a person's connection changes that person's.
 */
export function serveMailPins(store, fields, judge, { now = Date.now() } = {}) {
  if (!store?.mailRows || !store.sql) return { served: false };
  const { op, chat, section, userId, audience, handles } = fields;
  const no = (error) => ({ served: true, ok: false, error });
  const filed = section === undefined ? null : sectionName(section);
  if (section !== undefined && (op !== "pin" || filed === null)) return no("invalid");
  if (audience !== "member" || (judge?.clearance ?? null) === null || !["list", "pin", "unpin"].includes(op)) return no("invalid");
  if (op === "list" ? chat !== undefined : !text(chat)) return no("invalid");
  const ctx = contextOf(store, { userId, handles }, judge, now);
  const { person } = ctx.reader;
  if (person === null) return no("invalid");
  let moved = false;
  if (op !== "list") {
    const meant = chatMeant(ctx, chat);
    if (op === "pin") {
      if (meant === null) return no("not_found");
      const done = pin(ctx, meant, filed);
      if (done === "full") return no("full");
      moved = done === "pinned";
      // One they can no longer open can still be taken off, by the key it was pinned by.
    } else moved = unpin(ctx, meant ?? chat);
  }
  if (moved) store.mailRows.changes.changed({ what: "pins", person });
  const pinned = pinnedRows(ctx);
  return { served: true, ok: true, pinned, people: ctx.people, me: ctx.reader.me, notes: { ...ctx.notes, ...Object.fromEntries([...ctx.reader.titled].map((path) => [path, path])) } };
}
