/**
 * The chats a person pinned to the top of Agent Mail (SUPA-292), kept here in the workspace's own object so they are the
 * same on every device of theirs: `ws_mail_pins`, one row per person per chat, in the order they were pinned.
 *
 * - A row is keyed by the person's account id, which the gateway takes from the session and never from the request.
 *   Every query names one person, so one person's pins are never told to another.
 * - A pin is a chat's key and grants nothing. Each read judges the chat again (`chats.js` `pinnedRows`), and one the
 *   person may no longer see is left out, not dropped: it is back where it was if their access is.
 * - A chat's key can change as the org chart does (`sameChat.js`), so a kept key is turned into today's before it is used.
 */

import { chatNamed } from "./chatSides.js";
import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all } from "./walk.js";

export const MAX_PINS = 50;

/** The keys `who` pinned, as they were kept, in order. */
const keptBy = (sql, who) => all(sql.exec(`SELECT chat FROM ${T.pins} WHERE who = ? ORDER BY place`, who)).map((row) => row.chat);

/** The chats the reader pinned, by today's keys, each once. Only a person has any. */
export function pinnedChats(ctx) {
  const { person } = ctx.reader;
  return person === null ? [] : [...new Set(keptBy(ctx.sql, person).map((chat) => chatNamed(ctx, chat)))];
}

/** Pins a chat last. Answers "already", "full" or "pinned". */
export function pin(ctx, chat) {
  const { sql, reader } = ctx;
  if (pinnedChats(ctx).includes(chat)) return "already";
  if (keptBy(sql, reader.person).length >= MAX_PINS) return "full";
  sql.exec(`INSERT INTO ${T.pins} (who, chat, place) SELECT ?, ?, COALESCE(MAX(place), 0) + 1 FROM ${T.pins} WHERE who = ?`, reader.person, chat, reader.person);
  return "pinned";
}

/** Takes a chat's pin away, whichever of its keys it was kept under. Answers whether there was one. */
export function unpin(ctx, chat) {
  const { sql, reader } = ctx;
  const gone = keptBy(sql, reader.person).filter((kept) => kept === chat || chatNamed(ctx, kept) === chat);
  for (const kept of gone) sql.exec(`DELETE FROM ${T.pins} WHERE who = ? AND chat = ?`, reader.person, kept);
  return gone.length > 0;
}
