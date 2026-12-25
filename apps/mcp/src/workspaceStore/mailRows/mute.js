/**
 * Topics and chats a person muted (Dev, 2026-12-24, boards 11 and 13: "Mute"): one row each beside their read marks in
 * `ws_mail_seen`, as `mute:<thread>` or `mute-chat:<chat>`.
 *
 * - What is muted never shows as unread and is counted in no unread number, whoever writes in it. Nothing else changes:
 *   it stays in its list, and an ask that waits on them still says so there and in Needs you, so muting hides news and
 *   never a question. Between Mute and Mark as unread their last word counts: muting ends the marks they made before it,
 *   and one they mark unread after it is unread.
 * - It is the person's own, by the account the gateway judged the call by. Nobody else is told, and a bot's list has it
 *   as before.
 * - A chat's key can change as the org chart does (`sameChat.js`), so a kept key is turned into today's before it is used.
 */

import { chatNamed } from "./chatSides.js";
import { MAIL_ROW_TABLES as T, MUTE, MUTE_CHAT, UNREAD } from "./schema.js";
import { all } from "./walk.js";

/** The most one person keeps muted; the oldest makes room. */
export const MAX_MUTES = 500;

const keptBy = (sql, who) => all(sql.exec(`SELECT thread FROM ${T.seen} WHERE who = ? AND thread >= 'mute' AND thread < 'mutf' ORDER BY seen_at DESC, thread`, who)).map((row) => row.thread);

/** What the reader muted: threads by id, and chats by today's keys. */
export function mutedBy(ctx) {
  const { person } = ctx.reader;
  const kept = person === null ? [] : keptBy(ctx.sql, person);
  const under = (prefix) => kept.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length));
  return { threads: new Set(under(MUTE)), chats: new Set(under(MUTE_CHAT).map((chat) => chatNamed(ctx, chat))) };
}

/** Ends the reader's own unread marks in what they mute. Answers whether there were any. */
function endUnread(ctx, { thread, chat }) {
  const { sql, reader, seen } = ctx;
  const kept = [...seen.kept];
  const inChat = () => all(sql.exec(`SELECT id, note_id, chat FROM ${T.threads} WHERE id IN (SELECT value FROM json_each(?))`, JSON.stringify(kept))).filter((row) => reader.chats.of(row.note_id, row.chat) === chat).map((row) => row.id);
  const gone = kept.length === 0 ? [] : thread !== undefined ? kept.filter((id) => id === thread) : inChat();
  if (gone.length > 0) sql.exec(`DELETE FROM ${T.seen} WHERE who = ? AND thread IN (SELECT value FROM json_each(?))`, reader.person, JSON.stringify(gone.map((id) => UNREAD + id)));
  return gone.length > 0;
}

/** Mutes one thread or one chat, or lets it be heard again. Answers whether that changed anything. */
export function setMuted(ctx, { thread, chat }, on, now) {
  const { sql, reader } = ctx;
  const { person } = reader;
  const kept = keptBy(sql, person);
  const had = kept.filter((key) => (thread !== undefined ? key === MUTE + thread : key.startsWith(MUTE_CHAT) && chatNamed(ctx, key.slice(MUTE_CHAT.length)) === chat));
  const ended = on && endUnread(ctx, { thread, chat });
  if (on === had.length > 0) return ended;
  const gone = on ? kept.slice(MAX_MUTES - 1) : had;
  if (gone.length > 0) sql.exec(`DELETE FROM ${T.seen} WHERE who = ? AND thread IN (SELECT value FROM json_each(?))`, person, JSON.stringify(gone));
  if (on) sql.exec(`INSERT INTO ${T.seen} (who, thread, seen_at) VALUES (?, ?, ?)`, person, thread !== undefined ? MUTE + thread : MUTE_CHAT + chat, now);
  return true;
}
