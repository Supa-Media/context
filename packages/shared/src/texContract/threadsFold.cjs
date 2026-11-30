/**
 * A chat's conversation threads folded from its threads ledger, with no imports: the classifier
 * (in Tex's repository), the conversations view (`apps/mcp/src/texStore/historyView.js`)
 * and the Tex page's conversations (`apps/mcp/src/http/texPage/conversations.js`) all read threads this way, and the
 * view is bundled by Workers (the email Worker among them) that must not pull in the classifier's model calls.
 */

const THREADS_SUFFIX = ".threads";
/** The most threads the prompt lists; the rest are reached with `read_thread`. */
const MAX_LISTED = 50;
const TITLE_CHARS = 60;
const DESCRIPTION_CHARS = 240;
const THREAD_ID = /^t[1-9][0-9]{0,5}$/;
/** The most thread entries one read takes: far more than any chat's threads. */
const MAX_READ = 5000;
const MAX_PAGES = 20;

/**
 * The threads as they stand, from the ledger's `thread` entries (any order): `{threads, start}`. Each thread
 * `{id, title, description, status, texts, at, last}`: the newest entry's words and status, every entry's texts.
 * `start` is when the first entry was written (null with none).
 */
function foldThreads(entries) {
  const byId = new Map();
  let start = null;
  const sorted = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.kind === "thread" && typeof entry.thread === "string" && THREAD_ID.test(entry.thread) && Number.isSafeInteger(entry.at)).sort((a, b) => a.at - b.at || (a.seq ?? 0) - (b.seq ?? 0));
  for (const entry of sorted) {
    start = start === null ? entry.at : Math.min(start, entry.at);
    const was = byId.get(entry.thread) ?? { id: entry.thread, title: "", description: "", status: "open", texts: [], at: entry.at, last: entry.at };
    const texts = Array.isArray(entry.texts) ? entry.texts.filter((id) => typeof id === "string") : [];
    byId.set(entry.thread, {
      ...was,
      title: typeof entry.title === "string" && entry.title.trim() !== "" ? entry.title.trim().slice(0, TITLE_CHARS) : was.title,
      description: typeof entry.description === "string" && entry.description.trim() !== "" ? entry.description.trim().slice(0, DESCRIPTION_CHARS) : was.description,
      status: entry.status === "finished" ? "finished" : entry.status === "open" ? "open" : was.status,
      texts: [...new Set([...was.texts, ...texts])],
      last: texts.length > 0 ? entry.at : was.last,
    });
  }
  return { threads: [...byId.values()], start };
}

/** Which threads the prompt lists: open first, newest first, then the most recently finished, `MAX_LISTED` in all. */
function listedThreads(threads, max = MAX_LISTED) {
  const open = threads.filter((thread) => thread.status === "open").sort((a, b) => b.last - a.last);
  const finished = threads.filter((thread) => thread.status !== "open").sort((a, b) => b.last - a.last);
  return [...open, ...finished].slice(0, max);
}

/** The threads ledger's chat name for a chat. */
const threadsChat = (chat) => `${chat}${THREADS_SUFFIX}`;

/**
 * The chat's threads, read from its threads ledger (`ledger`, the chat's Tex ledger handle), with the entries they were
 * folded from; empty when there is none or it can't be read.
 */
async function readThreads(ledger, chat) {
  if (ledger === null || typeof ledger?.read !== "function" || typeof chat !== "string") return { ...foldThreads([]), entries: [] };
  try {
    // Paged: a chat replayed from its whole history (`threadsBackfill.js`) can hold more entries than one read.
    const entries = [];
    let after = 0;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const read = await ledger.read(threadsChat(chat), { after, limit: MAX_READ });
      if (Array.isArray(read?.entries)) entries.push(...read.entries);
      if (!Number.isSafeInteger(read?.next)) break;
      after = read.next;
    }
    return { ...foldThreads(entries), entries };
  } catch {
    return { ...foldThreads([]), entries: [] };
  }
}

module.exports = { THREADS_SUFFIX, MAX_LISTED, TITLE_CHARS, DESCRIPTION_CHARS, foldThreads, listedThreads, threadsChat, readThreads };
