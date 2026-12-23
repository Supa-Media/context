/**
 * Agent Mail's list of chats (SUPA-292; `reads.js` has the shapes): who each is with, what it is called, and whether it
 * is the reader's own mail or the team's.
 *
 * Who a chat is with is its parties, not everyone whose name is on a line. A chat named for two sides is with those two.
 * Any other is a note many may write in: an app or a one-off helper that signed a line is marked `kind: "app"` and
 * counted as nobody, and whoever left the note's mail is dropped.
 *
 * Inbox is mail between the reader and one other, and a group only while something in it is theirs to answer: a thread
 * still open that waits on them or was sent to them by name. Every other chat they may see is Team's.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import notePreview from "../../../../../packages/shared/src/texShared/notePreview.cjs";
import mailThreads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all, cursorOf, merged, nextOf, pageOf, shareOf, walk } from "./walk.js";
import { overdueIn } from "./asks.js";
import { pairOf } from "./sameChat.js";

const { alsoOf } = mail;
const { noteTitleOf } = notePreview;
const { AUTO_CLOSE_MS } = mailThreads;

/** How many of a chat's newest threads are looked at for one this person has not read. */
const UNREAD_LOOK = 5;
const list = (values) => JSON.stringify([...values]);

/** A chat's notes this reader may see, newest first; [] for a chat that is not there or not theirs to see. */
export function chatNotes(ctx, chat) {
  return ctx.reader.chats
    .notesOf(chat)
    .filter((note) => ctx.sees(note))
    .sort((a, b) => b.last_at - a.last_at || (a.note_id < b.note_id ? 1 : -1));
}

const sidesOf = (ctx, noteId) => all(ctx.sql.exec(`SELECT side FROM ${T.sides} WHERE note_id = ?`, noteId)).map((row) => row.side);

/** The chat a caller named, as it is shown now: it may hold a key from before its notes were one (`sameChat.js`). */
export function chatNamed(ctx, chat) {
  const row = all(ctx.sql.exec(`SELECT note_id FROM ${T.notes} WHERE chat = ?`, chat)).find((note) => ctx.sees(note));
  return row === undefined ? chat : ctx.reader.chats.of(row.note_id, chat);
}

/** What a chat that is a note is called: the note's own title, its heading, or its file's name. Null for a pair. */
export function titleOf(ctx, chat, noteId) {
  if (pairOf(chat) !== null) return null;
  const path = ctx.uses(noteId);
  if (path === null) return null;
  let props = null;
  try {
    props = JSON.parse(ctx.store.facts?.props?.({ paths: [path] }, (each) => ctx.judge.sees({ path: each }))?.props?.[0]?.props ?? "null");
  } catch {
    // A note whose facts can't be read is called by its file's name.
  }
  const said = [props?.properties?.title, props?.heading].find((each) => typeof each === "string" && each.trim() !== "");
  return said?.trim().slice(0, 200) ?? (noteTitleOf(path, null) || null);
}

/**
 * Who a chat is with, less the reader, as ids: `{ parties, apps }`, a bot and the position it holds as one. Where
 * everyone else has left, they are still who it was with.
 */
function withOf(ctx, chat, notes) {
  const { reader } = ctx;
  const pair = pairOf(chat);
  const here = new Set();
  const left = new Set();
  if (pair !== null) for (const side of pair) here.add(side);
  else {
    for (const note of notes) {
      const gone = new Set(JSON.parse(note.gone ?? "[]"));
      for (const side of sidesOf(ctx, note.note_id)) (gone.has(side) ? left : here).add(side);
    }
  }
  const others = (names) => {
    const ids = new Set([...names].filter((name) => !reader.isMe(name)).map((name) => reader.idOf(name)));
    ids.delete("everyone");
    ids.delete(null);
    for (const id of [...ids]) {
      const seat = reader.seatFor(id);
      if (seat !== null && seat.id !== id && ids.has(seat.id)) ids.delete(id);
    }
    const sorted = [...ids].sort();
    const apps = pair === null ? sorted.filter((id) => reader.isApp(id)) : [];
    return { parties: sorted.filter((id) => !apps.includes(id)), apps };
  };
  const now = others(here);
  return now.parties.length > 0 || left.size === 0 ? now : others([...here, ...left]);
}

/** The threads of a note open now, one index range each, as `standing` (`reads.js`) has it. */
const OPEN = ["t.state = 'waiting' AND (t.closes_at IS NULL OR t.closes_at > ?)", "t.state = 'answered' AND t.last_at > ?", "t.state = 'open' AND t.last_at > ?"];

/** Whether a thread still open in one of these notes waits on the reader, or has a line sent to them by name. */
function callsReader(ctx, notes) {
  const { sql, now, reader } = ctx;
  const forms = list(reader.forms);
  for (const { note_id: noteId } of notes) {
    for (const [index, open] of OPEN.entries()) {
      const since = index === 0 ? now : now - AUTO_CLOSE_MS;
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
      if (also.some((line) => alsoOf(line.text, line.recipient).some((side) => reader.isMe(side)))) return true;
    }
  }
  return false;
}

/** Whether a chat is in the reader's Inbox; `sides` is `withOf`'s. */
function isInbox(ctx, chat, notes, sides) {
  const mine = notes.filter((note) => sidesOf(ctx, note.note_id).some((side) => ctx.reader.isMe(side)));
  if (mine.length === 0) return false;
  const pair = pairOf(chat);
  if (pair !== null ? pair.some((side) => ctx.reader.isMe(side)) : sides.parties.length <= 1) return true;
  return callsReader(ctx, mine);
}

function chatOf(ctx, chat, notes, { parties, apps }) {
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
    const newest = [...new Set(notes.map((note) => note.chat))].flatMap((written) =>
      all(sql.exec(`SELECT id, note_id, archived, last_at, last_from FROM ${T.threads} WHERE chat = ? ORDER BY last_at DESC, id DESC LIMIT ?`, written, UNREAD_LOOK)),
    );
    unread = newest.some((row) => ctx.sees(row) && ctx.unread(row));
  }
  return {
    chat,
    title: titleOf(ctx, chat, notes[0].note_id),
    // The parties first, then the apps that wrote for somebody.
    with: [...parties, ...apps].map((id) => reader.describe(ctx.id(id))),
    section: parties.length === 1 && reader.directs.has(reader.seatFor(parties[0])?.id) ? "directs" : "others",
    last_at: notes[0].last_at,
    waiting_on_you: mine.n,
    waiting: mine.n > 0 ? "you" : other === null ? null : "other",
    waiting_on: ctx.id(mine.n > 0 ? mine.who : other),
    overdue: overdueIn(sql, ids, now),
    unread,
  };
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
    const written = row.chat ?? all(sql.exec(`SELECT chat FROM ${T.notes} WHERE note_id = ?`, row.note_id))[0]?.chat;
    if (written === undefined) return null;
    const chat = reader.chats.of(row.note_id, written);
    const notes = chatNotes(ctx, chat);
    const speaks = view === "team" ? notes[0] : notes.find(isMine);
    if (speaks?.note_id !== row.note_id) return null;
    const sides = withOf(ctx, chat, notes);
    return isInbox(ctx, chat, notes, sides) === (view === "inbox") ? { chat, notes, sides } : null;
  });
  return {
    chats: items.map(({ chat, notes, sides }) => {
      for (const note of notes) ctx.uses(note.note_id);
      return chatOf(ctx, chat, notes, sides);
    }),
    // Nothing is known of what this person has read: the page marks everything read once, so only later mail is new.
    first: reader.person !== null && !ctx.seen.known,
    next: more ? nextOf(last.at, last.id) : null,
  };
}
