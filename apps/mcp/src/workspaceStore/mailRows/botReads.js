/**
 * How far each bot has read each mail thread (SUPA-290, "I want to see when its read"): one row per bot per thread. A
 * note's receipts (`../mailReads.js`) say only that the note was opened, and one note holds many threads.
 *
 * - Only a connection bound as the bot moves its mark (`mail/reads.js` finds which), and only for a note the reader may see.
 * - `through` is the newest message handed over, so a message that came after a read is never called read.
 * - `at` is when `through` was first reached: reading the same thread again does not make an old read look new.
 *
 * People's own marks are `seen.js` and are shown to nobody else. Not made again from the notes, so kept while the rows
 * are off; losing it loses only the marks.
 */
import { MAIL_ROW_TABLES as T } from "./schema.js";
import { all } from "./walk.js";

const BOT = /^[a-z0-9][a-z0-9-]{0,39}$/;
const THREAD = /^t_[a-z0-9]{1,16}$/;
const MAX_THREADS = 100;

/** `bot` read these threads (`[{thread: "t_…", through}]`) of one note at `now`. Tells the open pages which marks moved. */
export function markBotReads(store, bot, noteId, threads, now) {
  if (!store?.mailRows || typeof bot !== "string" || !BOT.test(bot) || typeof noteId !== "string" || !Array.isArray(threads)) return 0;
  const moved = new Map();
  for (const { thread, through } of threads.slice(0, MAX_THREADS).filter((each) => each !== null && typeof each === "object")) {
    if (typeof thread !== "string" || !THREAD.test(thread) || !Number.isSafeInteger(through) || through <= 0) continue;
    const id = `${noteId}:${thread}`;
    // A thread this note doesn't have is no thread, and no mark goes past its newest message.
    const row = all(store.sql.exec(`SELECT chat, last_at FROM ${T.threads} WHERE id = ?`, id))[0];
    if (row === undefined) continue;
    const reached = Math.min(through, Number(row.last_at));
    const held = all(store.sql.exec(`SELECT through FROM ${T.botReads} WHERE thread = ? AND bot = ?`, id, bot))[0];
    if (held !== undefined && Number(held.through) >= reached) continue;
    store.sql.exec(`INSERT INTO ${T.botReads} (thread, bot, through, at) VALUES (?, ?, ?, ?) ON CONFLICT (thread, bot) DO UPDATE SET through = excluded.through, at = excluded.at`, id, bot, reached, now);
    moved.set(row.chat, [...(moved.get(row.chat) ?? []), id]);
  }
  for (const [chat, ids] of moved) store.mailRows.changes.changed({ note_id: noteId, chat, threads: ids, at: now, what: "read" });
  return moved.size;
}

/**
 * When each message was read by the bot it names, by message id: only the newest one a bot's mark covers, because the
 * mark says when that one was reached and nothing of those before it. `messages` are one thread's rows, newest first,
 * from its first page; `botOf` says which bot a recipient is, or null.
 */
export function readTimes(sql, thread, messages, botOf) {
  const marks = new Map(all(sql.exec(`SELECT bot, through, at FROM ${T.botReads} WHERE thread = ?`, thread)).map((row) => [row.bot, row]));
  const times = new Map();
  if (marks.size === 0) return times;
  const done = new Set();
  for (const message of messages) {
    const bot = botOf(message.recipient);
    if (bot === null || done.has(bot) || message.sender === bot) continue;
    const mark = marks.get(bot);
    if (mark === undefined || Number(message.sent) > Number(mark.through)) continue;
    done.add(bot);
    times.set(message.id, Number(mark.at));
  }
  return times;
}
