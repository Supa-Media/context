/**
 * Which threads one mail read handed a bot, and through which message (SUPA-290): what makes "Read 2:15 PM" under a
 * message true of that message, rather than of its note. `tools/notes/mailRead.js` says what it handed over as it makes
 * its answer; `reads.js` takes it once the call is done and keeps it with the bot's receipt.
 *
 * A list of threads shows titles and first words, so it hands over none. A read of the note itself hands over the lines
 * its text carries.
 */
import mail from "../../../../packages/shared/src/mail.cjs";

const { parseMail } = mail;

/** The most threads one read marks: a page of mail holds no more. */
export const MAX_THREADS_READ = 100;
const THREAD = /^t_[a-z0-9]{1,16}$/;

/** Per request: a read's store, or a view of it, shares one `objectReading`. */
const held = new WeakMap();
const keyOf = (store) => (store?.objectReading !== null && typeof store?.objectReading === "object" ? store.objectReading : store);

/** `[{thread, through}]`, newest first, from messages `{thread, at}` (`at` in milliseconds). */
export function throughOf(messages) {
  const newest = new Map();
  for (const { thread, at } of messages) {
    if (typeof thread !== "string" || !Number.isSafeInteger(at) || at <= 0) continue;
    const id = thread.slice(thread.lastIndexOf(":") + 1);
    if (THREAD.test(id) && at > (newest.get(id) ?? 0)) newest.set(id, at);
  }
  return [...newest].map(([thread, through]) => ({ thread, through })).sort((a, b) => b.through - a.through).slice(0, MAX_THREADS_READ);
}

/** The messages in a note's text, or in a tool's answer that carries it. */
export const messagesIn = (text) => parseMail(text).events.filter((event) => event.kind === "mail").map((event) => ({ thread: event.thread, at: Date.parse(event.at) }));

/** A read of the note at `path` handed these messages over. */
export function showed(store, path, messages) {
  const key = keyOf(store);
  if (key === null || typeof key !== "object") return;
  const paths = held.get(key) ?? new Map();
  paths.set(path, [...(paths.get(path) ?? []), ...messages]);
  held.set(key, paths);
}

/** What reads of `path` handed over since this was last asked. */
export function takeShown(store, path) {
  const paths = held.get(keyOf(store));
  const messages = paths?.get(path) ?? [];
  paths?.delete(path);
  return throughOf(messages);
}
