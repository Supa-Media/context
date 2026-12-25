/**
 * The chats a person pinned to the top of Agent Mail (SUPA-292), kept here in the workspace's own object so they are the
 * same on every device of theirs: `ws_mail_pins`, one row per person per chat, in the order they were pinned.
 *
 * - A row is keyed by the person's account id, which the gateway takes from the session and never from the request.
 *   Every query names one person, so one person's pins are never told to another.
 * - A pin is a chat's key and grants nothing. Each read judges the chat again (`chats.js` `pinnedRows`), and one the
 *   person may no longer see is left out, not dropped: it is back where it was if their access is.
 * - A chat's key can change as the org chart does (`sameChat.js`), so a kept key is turned into today's before it is used.
 * - A chat can be put in a section the person names instead ("Design crew"): the same row with `section` set. It is in one
 *   place at a time, and a section is there while a chat is in it, so none has to be made or taken away.
 */

import { chatNamed } from "./chatSides.js";
import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all } from "./walk.js";

/** Pinned and in sections, together. */
export const MAX_PINS = 100;
export const MAX_SECTION_NAME = 40;

/** What `who` pinned or put in a section, by the keys as they were kept, in order. */
const keptBy = (sql, who) => all(sql.exec(`SELECT chat, section FROM ${T.pins} WHERE who = ? ORDER BY place`, who));

/** The chats the reader pinned or put in a section, by today's keys, each once: `[chat, section or null]`. Only a person has any. */
export function pinnedChats(ctx) {
  const { person } = ctx.reader;
  const by = new Map();
  for (const { chat, section } of person === null ? [] : keptBy(ctx.sql, person)) {
    const named = chatNamed(ctx, chat);
    if (!by.has(named)) by.set(named, section ?? null);
  }
  return [...by];
}

/** A section's name as it is kept, one line of 40 at most; null where it can't be one. */
export function sectionName(said) {
  if (typeof said !== "string") return null;
  // eslint-disable-next-line no-control-regex
  const name = said.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]+/g, " ").replace(/\s+/g, " ").trim();
  return name === "" || [...name].length > MAX_SECTION_NAME ? null : name;
}

/** Pins a chat last, or puts it last in a section. Answers "already", "full" or "pinned". */
export function pin(ctx, chat, said = null) {
  const { sql, reader } = ctx;
  const kept = pinnedChats(ctx);
  // The same name in other letters is the section they have.
  const section = said === null ? null : (kept.find(([, each]) => each?.toLowerCase() === said.toLowerCase())?.[1] ?? said);
  const had = kept.find(([each]) => each === chat);
  if (had !== undefined && had[1] === section) return "already";
  if (had === undefined && keptBy(sql, reader.person).length >= MAX_PINS) return "full";
  if (had !== undefined) unpin(ctx, chat);
  sql.exec(`INSERT INTO ${T.pins} (who, chat, place, section) SELECT ?, ?, COALESCE(MAX(place), 0) + 1, ? FROM ${T.pins} WHERE who = ?`, reader.person, chat, section, reader.person);
  return "pinned";
}

/** Takes a chat's pin away, or out of its section, whichever of its keys it was kept under. Answers whether there was one. */
export function unpin(ctx, chat) {
  const { sql, reader } = ctx;
  const gone = keptBy(sql, reader.person).map((row) => row.chat).filter((kept) => kept === chat || chatNamed(ctx, kept) === chat);
  for (const kept of gone) sql.exec(`DELETE FROM ${T.pins} WHERE who = ? AND chat = ?`, reader.person, kept);
  return gone.length > 0;
}
