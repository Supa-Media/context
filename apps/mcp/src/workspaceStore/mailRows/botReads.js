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
 * What is known of the bot each message names reading it, by message id: the time it did, or null where it has not. Two
 * messages at most for a bot: its newest, and before that the newest its mark covers, because a mark says when that one
 * was reached and nothing of those before it. A bot that had read nothing here by the time a message was sent has no
 * marks to go by (its connection may not be bound), so nothing is said of it. `messages` are one thread's rows, newest
 * first, from its first page; `botOf` says which bot a recipient is, or null.
 */
export function readTimes(sql, thread, messages, botOf) {
  const known = new Map();
  const bots = new Map();
  for (const message of messages) {
    const bot = botOf(message.recipient);
    if (bot === null || message.sender === bot) continue;
    if (!bots.has(bot)) {
      const mark = all(sql.exec(`SELECT through, at FROM ${T.botReads} WHERE thread = ? AND bot = ?`, thread, bot))[0] ?? null;
      const first = all(sql.exec(`SELECT at FROM ${T.botReads} WHERE bot = ? ORDER BY at LIMIT 1`, bot))[0]?.at ?? null;
      bots.set(bot, { mark, first, done: false, newest: true });
    }
    const held = bots.get(bot);
    if (held.done) continue;
    if (held.mark !== null && Number(message.sent) <= Number(held.mark.through)) {
      held.done = true;
      known.set(message.id, Number(held.mark.at));
    } else if (held.newest && held.first !== null && Number(held.first) <= Number(message.sent)) known.set(message.id, null);
    held.newest = false;
  }
  return known;
}
