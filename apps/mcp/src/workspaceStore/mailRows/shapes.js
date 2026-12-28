/**
 * What one note's mail is as rows (SUPA-292, `docs/decisions/note-mail-rows.md`). Pure: text in, rows out.
 * `writer.js` keeps them, `check.js` compares them, and both ask this one place, so a row and the check of it can only
 * differ if the stored row is wrong. Times are integer milliseconds, as every table keeps them.
 *
 * A thread's state is `mailThreads.cjs` `threadsOf`'s, never worked out here. That function closes a quiet thread by
 * reading the clock, and a row can't: it is stored as it stands with no time passing, beside `closes_at`, the moment
 * the same function would close it. A reader treats a row whose `closes_at` has passed as closed (`stateAt`).
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import mailThreads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import { isArchivedPath } from "../../mail/archive.js";
import { groupMembersOf, groupNameOf, isGroupText } from "../../mail/botGroups.js";

const { EVERYONE, SILENT_KINDS, alsoOf, parseMail } = mail;
const { excerptOf, threadsOf, titleOf } = mailThreads;

/** The latest time a Date holds: every thread that would ever close by itself has, by then. */
const END_OF_TIME = 8.64e15;
/** An archive copy of a mail note: `archive/mail-2026-12/<the note's own path>` (`mail/archive.js` `archiveRootFor`). */
const COPY = /^archive\/mail-\d{4}-\d{2}\/(.+)$/;
/** A second copy in one month, once the first is full (`copyPath`): `<path>--2.md`. */
const PART = /--[2-9]\d*\.md$/;
/** A conversation between two sides is named by them, and one can span notes in the old folder and the new. */
const DIRECT = /^(?:inbox\/)?mail\/direct\/([^/]+)\.md$/;

/** The chat a note's mail belongs to: its two sides for a direct conversation, else the note itself. */
export const chatOf = (path, noteId) => DIRECT.exec(path ?? "")?.[1] ?? noteId;

/** The paths of the note an archive copy was made from, likeliest first; [] for a path that is no copy. */
export function copiedFrom(path) {
  const own = COPY.exec(path ?? "")?.[1];
  if (own === undefined) return [];
  return PART.test(own) ? [own, own.replace(PART, ".md")] : [own];
}

/** Whether mail at this path is a record: nobody is waited on in it. */
export const isRecord = (path) => isArchivedPath(path);

/** A message's kind as a row says it. An opener is an ask or a note by whether it names one reader, as threads read it. */
function kindOf(event) {
  if (SILENT_KINDS.includes(event.mailKind)) return event.mailKind;
  if (event.replyTo !== null) return "reply";
  return typeof event.to === "string" && event.to !== "" && event.to !== EVERYONE ? "ask" : "note";
}

/** Every column of a message but its `seq`, which the writer gives it, and its id. */
export const MESSAGE_FIELDS = Object.freeze(["thread", "note_id", "chat", "at", "sender", "recipient", "kind", "reply_to", "text", "app", "used", "mail_kind", "archived"]);
export const THREAD_FIELDS = Object.freeze(["note_id", "chat", "topic", "opened_by", "state", "waiting_on", "since", "closes_at", "last_at", "last_from", "excerpt", "count", "closed_by", "reason", "archived", "answer"]);

const ms = (time) => (time === null || time === undefined ? null : Date.parse(time));

/** The fields in which two rows of one id differ. */
export const differingFields = (fields, a, b) => fields.filter((field) => (a[field] ?? null) !== (b[field] ?? null));

/**
 * A note's mail lines, each with its row id. A line is told apart by its time in its note; two lines written in one
 * millisecond (a merged pair note) are told apart by order.
 */
export function linesOf(text) {
  const { block, events } = parseMail(text);
  const seen = new Map();
  const ids = new Map();
  for (const event of events) {
    if (event.kind !== "mail") continue;
    const at = Date.parse(event.at);
    const nth = (seen.get(at) ?? 0) + 1;
    seen.set(at, nth);
    ids.set(event, nth === 1 ? String(at) : `${at}~${nth}`);
  }
  return { block, events, ids };
}

/**
 * The rows of `events`. `place` is `{ noteId, chat, archived }`: `noteId` is the live note's even for an archive
 * copy's lines, and `archived` is the copy's own id, or null for live mail.
 */
export function rowsOf({ events, ids }, { noteId, chat, archived = null }) {
  const threadId = (id) => `${noteId}:${id}`;
  const messages = [];
  const newest = new Map();
  for (const event of events) {
    if (event.kind !== "mail") continue;
    messages.push({
      id: `${noteId}:${ids.get(event)}`,
      thread: threadId(event.thread),
      note_id: noteId,
      chat,
      at: ms(event.at),
      sender: event.from,
      recipient: event.asks ?? event.to ?? null,
      kind: kindOf(event),
      reply_to: event.replyTo === null ? null : `${noteId}:${ms(event.replyTo)}`,
      text: event.text,
      app: event.app ?? null,
      used: event.used ?? null,
      mail_kind: event.mailKind ?? null,
      archived,
    });
    const last = newest.get(event.thread);
    if (last === undefined || !SILENT_KINDS.includes(event.mailKind)) newest.set(event.thread, event);
  }
  const still = threadsOf(events, Number.NaN, chat);
  const ended = threadsOf(events, END_OF_TIME, chat);
  const threads = still.map((thread, index) => {
    const end = ended[index];
    const row = {
      id: threadId(thread.id),
      note_id: noteId,
      chat,
      topic: titleOf(thread),
      opened_by: thread.from,
      state: thread.state,
      waiting_on: thread.waitingOn,
      since: ms(thread.since),
      closes_at: end.auto ? ms(end.since) : null,
      last_at: ms(thread.lastAt),
      last_from: newest.get(thread.id).from,
      excerpt: excerptOf(newest.get(thread.id).text),
      count: thread.replies + 1,
      closed_by: thread.closedBy,
      reason: thread.reason,
      archived,
      answer: archived === null ? thread.answer : null,
    };
    if (archived === null || row.state === "closed") return row;
    // Archived mail is a record nobody is waited on in: a thread still open in the copy went on somewhere else.
    return { ...row, state: "closed", waiting_on: null, since: end.auto ? ms(end.since) : row.last_at, closes_at: null, reason: end.reason ?? "archived" };
  });
  return { messages, threads };
}

/** How a thread row stands at `now` (ms): closed once its `closes_at` has passed. */
export function stateAt(row, now) {
  if (row.state === "closed" || row.closes_at === null || row.closes_at > now) return { state: row.state, waiting_on: row.waiting_on, since: row.since };
  return { state: "closed", waiting_on: null, since: row.closes_at };
}

/**
 * The sides of a note's mail, as `ws_mail_sides` keeps them: a direct conversation's two seats from its name, everyone
 * who joined, a group's members (`mail/botGroups.js`), and everyone a line is from, to, or owed by (`[also: …]`). A position is `pos-5`, never `role:pos-5`, and
 * `everyone` is no side.
 */
export function sidesOf({ chat, noteId, joined, members = [], lines }) {
  const sides = new Set(chat === noteId ? [...joined, ...members] : [...chat.split("--"), ...joined]);
  for (const { sender, recipient, text } of lines) {
    for (const side of [sender, recipient, ...alsoOf(text, recipient)]) {
      if (side && side !== EVERYONE) sides.add(side.replace(/^role:/, ""));
    }
  }
  return [...sides].sort();
}

/**
 * Who left a note's mail and has not come back, sorted: their newest line of any kind is their leave (`mail.js` reads it
 * the same way). A name that never joined, such as an app's, has not left.
 */
export function goneNames(events) {
  const newest = new Map(events.map((event) => [event.from, event.kind]));
  return [...newest].filter(([, kind]) => kind === "left").map(([name]) => name).sort();
}

/** A group note's name and members, as `ws_mail_notes.grouped` keeps them, or null for any other note. */
export function groupedOf(text) {
  const members = isGroupText(text) ? groupMembersOf(text) : [];
  return members.length === 0 ? null : JSON.stringify({ name: groupNameOf(text), members });
}

/** The members of a group's row, or [] where it has none kept. */
export const membersIn = (grouped) => (typeof grouped === "string" ? JSON.parse(grouped).members : []);

const FENCE = new TextEncoder().encode("```mail");

/** Whether a note's bytes can hold mail, without decoding them: most saves are notes with none. */
export function mayHoldMail(bytes) {
  for (let at = bytes.indexOf(FENCE[0]); at !== -1; at = bytes.indexOf(FENCE[0], at + 1)) {
    if (FENCE.every((byte, index) => bytes[at + index] === byte)) return true;
  }
  return false;
}

/** A 53-bit hash of `text` up to `end`: whether a mail block still starts with what its rows were made from. */
export function prefixHash(text, start, end) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let at = start; at < end; at += 1) {
    const code = text.charCodeAt(at);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}
