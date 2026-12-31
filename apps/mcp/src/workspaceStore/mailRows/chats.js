/**
 * Agent Mail's list of chats (SUPA-292; `reads.js` has the shapes): who each is with, what it is called, and whether it
 * is the reader's own mail or the team's.
 *
 * Who a chat is with is its parties, not everyone whose name is on a line. A chat named for two sides is with those two.
 * Any other is a note many may write in: an app or a one-off helper that signed a line is marked `kind: "app"` and
 * counted as nobody, and whoever left the note's mail is dropped.
 *
 * Inbox is mail between the reader and one other, and a group with people in it that they are a member of
 * (`mail/botGroups.js`). A group of bots alone, or any other note many write in, is only while something in it is theirs
 * to answer: a thread still open that waits on them or was sent to them by name. Every other chat they may see is Team's.
 *
 * The reader's own people, whom they report to, work beside and are reported to by (`yourPeople.js`), are on the Inbox's
 * first page however old their mail is, and with no time where there is none yet (Seyi, 2026-12-22 and 2026-12-23), so
 * the list is also who the reader can write to. `section` says which each is: "bosses", "peers", "directs", or "others".
 *
 * That page also has `pinned`: the chats the reader pinned (`pins.js`), in order, whole rows of either view.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all, cursorOf, merged, nextOf, pageOf, shareOf, walk } from "./walk.js";
import { overdueIn } from "./asks.js";
import { chatNotes, groupIn, headOf, sidesOf, withOf } from "./chatSides.js";
import { pinnedChats } from "./pins.js";
import { pairOf } from "./sameChat.js";
import { isPersonMember } from "../../mail/botGroups.js";

const { alsoOf } = mail;
const { AUTO_CLOSE_MS } = mailThreads;

/** The most of a chat's threads that are counted as not read: the page says "99+" past 99. */
const UNREAD_MOST = 100;
/** How many of one of the reader's people's notes are looked through for the one that is mail with them alone. */
const DIRECT_LOOK = 20;
const list = (values) => JSON.stringify([...values]);

/** The threads of a note open now, one index range each, as `standing` (`reads.js`) has it. */
const OPEN = ["t.state = 'waiting' AND (t.closes_at IS NULL OR t.closes_at > ?)", "t.state = 'answered' AND t.last_at > ?", "t.state = 'open' AND t.last_at > ?"];

/** Whether a thread still open in one of these notes waits on the reader, or has a line sent to them by name. */
function callsReader(ctx, notes) {
  const { sql, now, reader } = ctx;
  // A line to a position Tex works for them calls Tex, until the thread is theirs (`texMail.js`).
  const forms = list(reader.ownForms);
  for (const { note_id: noteId } of notes) {
    if (ctx.passedTo(noteId).some((each) => each.waits)) return true;
    const day = now - AUTO_CLOSE_MS;
    // Most notes have no thread open, and one lookup says so.
    const states = all(sql.exec(OPEN.map((open, index) => `SELECT ${index} AS state WHERE EXISTS (SELECT 1 FROM ${T.threads} t WHERE t.note_id = ? AND ${open})`).join(" UNION ALL "), noteId, now, noteId, day, noteId, day));
    for (const { state } of states) {
      const open = OPEN[state];
      const since = state === 0 ? now : day;
      const named = all(
        sql.exec(
          `SELECT 1 AS found FROM ${T.threads} t WHERE t.note_id = ? AND ${open} AND (t.waiting_on IN (SELECT value FROM json_each(?))
             OR EXISTS (SELECT 1 FROM ${T.messages} m WHERE m.thread = t.id AND m.recipient IN (SELECT value FROM json_each(?)))) LIMIT 1`,
          noteId, since, forms, forms,
        ),
      );
      if (named.length > 0) return true;
      // A line owed by several positions names the rest of them in its words.
      const also = all(sql.exec(`SELECT m.text, m.recipient FROM ${T.threads} t CROSS JOIN ${T.messages} m ON m.thread = t.id WHERE t.note_id = ? AND ${open} AND m.text LIKE '%[also: %'`, noteId, since));
      if (also.some((line) => alsoOf(line.text, line.recipient).some((side) => reader.isMe(side) && !reader.texForms.includes(side)))) return true;
    }
  }
  return false;
}

/** Whether a chat is in the reader's Inbox; `sides` is `withOf`'s. */
function isInbox(ctx, chat, notes, sides) {
  const group = groupIn(notes);
  if (group !== null && group.members.some(isPersonMember)) return group.members.some((each) => ctx.reader.isMe(each));
  const mine = notes.filter((note) => sidesOf(ctx, note.note_id).some((side) => ctx.reader.isMe(side)));
  if (mine.length === 0) return false;
  const pair = pairOf(chat);
  if (pair !== null ? pair.some((side) => ctx.reader.isMe(side)) : sides.parties.length <= 1) return true;
  return callsReader(ctx, mine);
}

function chatOf(ctx, chat, notes, { parties }) {
  const { sql, now, reader } = ctx;
  const ids = list(notes.map((note) => note.note_id));
  // What the reader put off is not their turn until it is back, and nobody else's either.
  const asides = ctx.asides();
  const offNow = (ctx.offThreads ??= [...asides].filter(([, each]) => !each.archived && !each.due).map(([id]) => id));
  const off = list(offNow);
  // One they archived still waits on them, and says nothing of whom else it waits on.
  const quiet = list([...asides].filter(([, each]) => !each.due).map(([id]) => id));
  // Of what went to a position Tex holds, only what was passed on waits on them.
  const passed = notes.flatMap((note) => ctx.passedTo(note.note_id)).filter((each) => each.waits && !offNow.includes(each.id)).length;
  const mine = all(
    sql.exec(
      `SELECT COUNT(*) AS n, MIN(waiting_on) AS who FROM ${T.threads} WHERE state = 'waiting' AND waiting_on IN (SELECT value FROM json_each(?)) AND note_id IN (SELECT value FROM json_each(?)) AND (closes_at IS NULL OR closes_at > ?) AND id NOT IN (SELECT value FROM json_each(?))`,
      list(reader.ownForms), ids, now, off,
    ),
  )[0];
  if (passed > 0) Object.assign(mine, { n: mine.n + passed, who: mine.who ?? reader.texForms[0] });
  // Whom it waits on when it isn't the reader: the newest waiting thread's.
  let other = null;
  if (mine.n === 0) {
    for (const note of notes) {
      other = all(sql.exec(`SELECT waiting_on FROM ${T.threads} WHERE note_id = ? AND state = 'waiting' AND (closes_at IS NULL OR closes_at > ?) AND id NOT IN (SELECT value FROM json_each(?)) ${note.only === undefined ? "" : "AND id IN (SELECT value FROM json_each(?)) "}ORDER BY last_at DESC, id DESC LIMIT 1`, note.note_id, now, quiet, ...(note.only === undefined ? [] : [list(note.only)])))[0]?.waiting_on ?? null;
      if (other !== null) break;
    }
  }
  // Its open threads with something in them this person has not read. A closed one needs nothing from them.
  let unread = 0;
  if (reader.person !== null) {
    const since = ctx.seen.everything ?? 0;
    const kept = list([...ctx.seen.kept, ...[...asides].filter(([, each]) => each.due).map(([id]) => id)]);
    for (const { note_id: noteId, only } of notes) {
      for (const [state, open] of OPEN.entries()) {
        const later = all(sql.exec(`SELECT t.id, t.note_id, t.chat, t.archived, t.last_at, t.last_from FROM ${T.threads} t WHERE t.note_id = ? AND ${open} AND (t.last_at > ? OR t.id IN (SELECT value FROM json_each(?))) ORDER BY t.last_at DESC, t.id DESC LIMIT ?`, noteId, state === 0 ? now : now - AUTO_CLOSE_MS, since, kept, UNREAD_MOST));
        unread += later.filter((row) => only?.has(row.id) !== false && ctx.sees(row) && ctx.unread(row)).length;
      }
      // One whose time came is open again, though it went quiet meanwhile.
      unread += [...asides.values()].filter(({ row, due }) => due && row.note_id === noteId && ctx.stands(row).state === "closed" && only?.has(row.id) !== false && ctx.sees(row)).length;
    }
  }
  return {
    chat,
    ...headOf(ctx, chat, notes),
    section: (groupIn(notes) === null && parties.length === 1 ? reader.yours.get(reader.seatFor(parties[0])?.id)?.section : undefined) ?? "others",
    note: ctx.uses(notes[0].note_id),
    last_at: notes[0].last_at,
    waiting_on_you: mine.n,
    waiting: mine.n > 0 ? "you" : other === null ? null : "other",
    waiting_on: ctx.id(mine.n > 0 ? mine.who : other),
    overdue: overdueIn(sql, ids, now, off),
    unread: unread > 0,
    unread_count: Math.min(unread, UNREAD_MOST),
    ...(ctx.muted().chats.has(chat) ? { muted: true } : {}),
  };
}

/** The row of a chat with no mail in it yet. */
const quietRow = (ctx, chat, section) => ({ chat, ...headOf(ctx, chat, []), section, note: null, last_at: null, waiting_on_you: 0, waiting: null, waiting_on: null, overdue: false, unread: false, unread_count: 0, ...(ctx.muted().chats.has(chat) ? { muted: true } : {}) });

/** Whether a position is held and the reader can open it: one they can't is not said. */
const isShown = (ctx, seat) => typeof seat.actor === "string" && seat.actor !== "" && ctx.judge.sees({ path: seat.path });

/** The mail between the reader and one of their people: its chat as a row, or a row with no time where there is none. */
function personRow(ctx, seat) {
  const { sql, reader } = ctx;
  const { section, own } = reader.yours.get(seat.id);
  const pair = reader.chats.between(own, seat.id);
  const known = new Map();
  if (pair !== null) known.set(pair, chatNotes(ctx, pair));
  // Mail with them alone that is kept in a note of its own, such as one in the bot's folder.
  const theirs = [seat.id, ...(seat.aliases ?? [])].flatMap((name) => [name, `role:${name}`]);
  if (typeof seat.actor === "string" && seat.kind !== "human") theirs.push(seat.actor);
  for (const row of all(sql.exec(`SELECT DISTINCT n.note_id, n.chat FROM ${T.sides} a JOIN ${T.sides} b ON b.note_id = a.note_id JOIN ${T.notes} n ON n.note_id = a.note_id WHERE a.side IN (SELECT value FROM json_each(?)) AND b.side IN (SELECT value FROM json_each(?)) ORDER BY n.last_at DESC LIMIT ?`, list(theirs), list(reader.forms), DIRECT_LOOK))) {
    if (!ctx.sees(row)) continue;
    const chat = reader.chats.of(row.note_id, row.chat);
    if (!known.has(chat)) known.set(chat, chatNotes(ctx, chat));
  }
  // They may have signed a line in the reader's chat with someone else: that one is not theirs.
  const isWith = (id) => id === seat.actor || reader.seatFor(id)?.id === seat.id;
  for (const [chat, notes] of known) {
    if (notes.length === 0) continue;
    const sides = withOf(ctx, chat, notes);
    if (!sides.parties.every(isWith)) continue;
    if (groupIn(notes) === null && sides.parties.length === 1 && isInbox(ctx, chat, notes, sides)) return chatOf(ctx, chat, notes, sides);
  }
  return pair === null ? null : quietRow(ctx, pair, section);
}

/** One chat as a row, whichever view it is in: null where it isn't there or isn't the reader's to see. */
export function rowOfChat(ctx, chat) {
  const notes = chatNotes(ctx, chat);
  if (notes.length > 0) return chatOf(ctx, chat, notes, withOf(ctx, chat, notes));
  // Nothing written yet: only between a position of the reader's and another they can open.
  const { reader } = ctx;
  const sides = (pairOf(chat) ?? []).map((side) => reader.seats.find((seat) => seat.id === side));
  const other = sides.find((seat) => seat !== undefined && !reader.mine.has(seat.id));
  if (other === undefined || !sides.some((seat) => reader.mine.has(seat?.id)) || !isShown(ctx, other)) return null;
  return quietRow(ctx, chat, reader.yours.get(other.id)?.section ?? "others");
}

/** The reader's pinned chats as rows, in the order they were pinned, one in a section with its name as `filed`; `rows` are those already made. */
export function pinnedRows(ctx, rows = []) {
  const made = new Map(rows.map((row) => [row.chat, row]));
  return pinnedChats(ctx).flatMap(([chat, filed]) => {
    const row = made.get(chat) ?? rowOfChat(ctx, chat);
    return row === null ? [] : filed === null ? row : { ...row, filed };
  });
}

/** The reader's people none of these rows is with, each as a row of its own: one for whoever holds several of the positions, the one with the newest mail. */
function otherPeople(ctx, rows) {
  const { reader } = ctx;
  if (reader.person === null) return [];
  const there = new Set(rows.filter((row) => row.section !== "others").map((row) => reader.seatFor(row.with[0]?.id)?.actor));
  const found = new Map();
  for (const seat of reader.seats) {
    if (!reader.yours.has(seat.id) || there.has(seat.actor) || !isShown(ctx, seat)) continue;
    const row = personRow(ctx, seat);
    const had = found.get(seat.actor);
    if (row !== null && (had === undefined || (row.last_at ?? 0) > (had.last_at ?? 0))) found.set(seat.actor, row);
  }
  return [...found.values()];
}

/**
 * One page of either view. A chat may span several notes and is shown once, at its newest: each note asks whether a
 * newer one already spoke for the chat, so a chat never comes twice, on one page or across two.
 */
export function readChats(ctx, { view, next }) {
  const from = cursorOf(next);
  if ((view !== "inbox" && view !== "team") || from === null) return { served: true, error: "invalid_request" };
  const { sql, reader } = ctx;
  const rows =
    view === "team"
      ? walk((cursor, limit) => all(sql.exec(`SELECT note_id, chat, last_at, last_at AS at, note_id AS id FROM ${T.notes} WHERE (last_at, note_id) < (?, ?) ORDER BY last_at DESC, note_id DESC LIMIT ?`, cursor.at, cursor.id, limit)), from)
      : merged(
          reader.forms.map((side) =>
            walk((cursor, limit) => all(sql.exec(`SELECT note_id, last_at AS at, note_id AS id, (SELECT chat FROM ${T.notes} n WHERE n.note_id = ${T.sides}.note_id) AS chat FROM ${T.sides} WHERE side = ? AND (last_at, note_id) < (?, ?) ORDER BY last_at DESC, note_id DESC LIMIT ?`, side, cursor.at, cursor.id, limit)), from, shareOf(2)),
          ),
        );
  const isMine = (note) => sidesOf(ctx, note.note_id).some((side) => reader.isMe(side));
  let before = null;
  const { items, last, more } = pageOf(rows, (row) => {
    // Two of the reader's names on one note come one after the other.
    if (row.id === before) return null;
    before = row.id;
    if (!ctx.sees(row)) return null;
    if (typeof row.chat !== "string") return null;
    const chat = reader.chats.of(row.note_id, row.chat);
    const notes = chatNotes(ctx, chat);
    const speaks = view === "team" ? notes[0] : notes.find(isMine);
    if (speaks?.note_id !== row.note_id) return null;
    const sides = withOf(ctx, chat, notes);
    return isInbox(ctx, chat, notes, sides) === (view === "inbox") ? { chat, notes, sides } : null;
  });
  const chats = items.map(({ chat, notes, sides }) => chatOf(ctx, chat, notes, sides));
  // A note Tex works is newer than what is shown of it, so its row is put back in its place.
  if (reader.texSeats.size > 0) chats.sort((a, b) => b.last_at - a.last_at);
  const opening = view === "inbox" && next == null;
  const listed = opening ? [...chats, ...otherPeople(ctx, chats)] : chats;
  return {
    chats: listed,
    ...(opening ? { pinned: pinnedRows(ctx, listed) } : {}),
    // Nothing is known of what this person has read: the page marks everything read once, so only later mail is new.
    first: reader.person !== null && !ctx.seen.known,
    next: more ? nextOf(last.at, last.id) : null,
  };
}
