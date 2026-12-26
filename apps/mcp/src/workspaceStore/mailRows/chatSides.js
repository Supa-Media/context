/**
 * Who a chat of Agent Mail is with, and what it is called (SUPA-292), said the same way by the list of chats, a search
 * hit, an ask and an open thread: `headOf` answers `{ title, with }`, so nothing has to be named from a chat's key.
 * `chats.js` has the rules for who counts.
 */

import notePreview from "../../../../../packages/shared/src/texShared/notePreview.cjs";
import { MAIL_ROW_TABLES as T } from "./schema.js";
import { pairOf } from "./sameChat.js";
import { withoutTexMail } from "./texMail.js";
import { all } from "./walk.js";

const { noteTitleOf } = notePreview;

/** A chat's notes this reader may see, newest first; [] for a chat that is not there or not theirs to see. Found once an ask. */
export const chatNotes = (ctx, chat) => ctx.notesOf(chat);
/** The names in a note's mail. Read once an ask. */
export const sidesOf = (ctx, noteId) => ctx.sidesOf(noteId);

export function readNotes(ctx, chat) {
  return withoutTexMail(ctx, ctx.reader.chats.notesOf(chat).filter((note) => ctx.sees(note)))
    .sort((a, b) => b.last_at - a.last_at || (a.note_id < b.note_id ? 1 : -1));
}

export const readSides = (ctx, noteId) => all(ctx.sql.exec(`SELECT side FROM ${T.sides} WHERE note_id = ?`, noteId)).map((row) => row.side);

/** The chat a caller named, as it is shown now: it may hold a key from before its notes were one (`sameChat.js`). */
export function chatNamed(ctx, chat) {
  const row = all(ctx.sql.exec(`SELECT note_id FROM ${T.notes} WHERE chat = ?`, chat)).find((note) => ctx.sees(note));
  return row === undefined ? chat : ctx.reader.chats.of(row.note_id, chat);
}

/** What a chat that is a note is called: the note's own title, its heading, or its file's name. Null for a chat of two sides, which is called by who it is with. */
export function titleOf(ctx, chat, noteId) {
  if (pairOf(chat) !== null || ctx.reader.chats.isBetweenTwo(noteId, () => sidesOf(ctx, noteId))) return null;
  return noteTitle(ctx, noteId);
}

/** A note's own title, its heading, or its file's name; null for a note that is not there. */
export function noteTitle(ctx, noteId) {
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

/** The group these notes are, `{ name, members }` (`mail/botGroups.js`), or null: a chat of any other kind, or a group not saved since its members were kept. */
export const groupIn = (notes) => (typeof notes[0]?.grouped === "string" ? JSON.parse(notes[0].grouped) : null);

/**
 * Who a chat is with, less the reader, as ids: `{ parties, apps }`, a bot and the position it holds as one. Where
 * everyone else has left, they are still who it was with. A group is with its members, whoever has written in it.
 */
export function withOf(ctx, chat, notes) {
  const { reader } = ctx;
  const pair = pairOf(chat);
  const here = new Set();
  const left = new Set();
  if (pair !== null) for (const side of pair) here.add(side);
  else if (groupIn(notes) !== null) for (const member of groupIn(notes).members) here.add(member);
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

/**
 * `{ title, with, group? }` for a chat as it is shown: the parties first, then the apps that wrote for somebody. A group
 * says whether the reader is in it. Said once an
 * answer, and every note it is drawn from is judged again with that answer.
 */
export function headOf(ctx, chat, notes = chatNotes(ctx, chat)) {
  const said = ctx.heads.get(chat);
  if (said !== undefined) return said;
  for (const note of notes) ctx.uses(note.note_id);
  const { parties, apps } = withOf(ctx, chat, notes);
  const group = groupIn(notes);
  const head = { title: notes.length === 0 ? null : (group?.name ?? titleOf(ctx, chat, notes[0].note_id)), ...(group === null ? {} : { group: { in: group.members.some((each) => ctx.reader.isMe(each)) } }), with: [...parties, ...apps].map((id) => ctx.reader.describe(ctx.id(id))) };
  ctx.heads.set(chat, head);
  return head;
}
