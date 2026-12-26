/**
 * A CHAT'S LEDGER AS A READER OUTSIDE A TURN READS IT: a group chat's history file and conversations file, the Tex
 * page, Download as folders and the Lab (`packages/shared/src/texContract/membersSeal.cjs`). What was said while
 * someone in the chat now was away is left out, counted in the answer's `sealed`, and no entry carries a plain hash of
 * anyone's number. A chat with no members log reads as before, without those hashes. No entry carries the prompt words a
 * developer's turn keeps either (`capturedPrompt.js`), unless the caller names `captures: datedCaptures`, as the Lab does.
 *
 * `sealedLedger(ledger)` wraps a ledger whose `read` answers now (the object's own, `ledger.js`) or later (one over the
 * wire, `ledgerFor`); its answers come back the same way. Only `read` and `chats` are kept: nothing that writes, and
 * nothing that answers an entry another way.
 *
 * The seal is read once per wrapped ledger and chat, from the chat's own `members` steps; a read of it that fails seals
 * everything but the log's own steps. A chat's threads ledger (`<chat>.threads`) is read under its chat's seal, and a
 * thread any of whose entries is sealed is left out whole, so no later entry of it shows a title from before.
 */

import { MEMBERS_SNAPSHOT_READ, brokenSeal, roomSealOf, sealedAnswer, sealedThreadIds } from "../../../../packages/shared/src/texContract/membersSeal.cjs";
import { THREADS_SUFFIX } from "../../../../packages/shared/src/texContract/threadsFold.cjs";
import { withoutCaptures } from "./capturedPrompt.js";

/** Pages of a threads ledger read to find its sealed threads, and their size (as `threadsFold.cjs` reads it). */
const THREAD_PAGES = 20;
const THREAD_PAGE = 5000;

const isPromise = (value) => value !== null && typeof value === "object" && typeof value.then === "function";
/** `fn(value)`, now when `value` is, later when it is a promise. */
const then = (value, fn) => (isPromise(value) ? value.then(fn) : fn(value));
/** `fn()`, with `fallback(error)` for a throw now or a rejection later. */
function guarded(fn, fallback) {
  let value;
  try {
    value = fn();
  } catch (error) {
    return fallback(error);
  }
  return isPromise(value) ? value.catch(fallback) : value;
}

const baseChat = (chat) => (typeof chat === "string" && chat.endsWith(THREADS_SUFFIX) ? chat.slice(0, -THREADS_SUFFIX.length) : chat);

/** `ledger` read as a reader outside a turn may read it; null stays null. */
export function sealedLedger(ledger, { captures = withoutCaptures } = {}) {
  if (ledger === null || ledger === undefined || typeof ledger.read !== "function") return ledger;
  const seals = new Map();
  const threads = new Map();
  const sealOf = (chat) => {
    if (!seals.has(chat)) seals.set(chat, guarded(() => then(ledger.read(chat, { ...MEMBERS_SNAPSHOT_READ }), (answer) => roomSealOf(answer?.entries)), () => brokenSeal()));
    return seals.get(chat);
  };
  const threadIdsOf = (chat, seal) => {
    if (seal === null) return null;
    if (!threads.has(chat)) {
      const entries = [];
      const page = (after, n) =>
        then(ledger.read(chat, { after, limit: THREAD_PAGE }), (answer) => {
          if (Array.isArray(answer?.entries)) entries.push(...answer.entries);
          return Number.isSafeInteger(answer?.next) && n + 1 < THREAD_PAGES ? page(answer.next, n + 1) : sealedThreadIds(entries, seal);
        });
      // A threads ledger that can't be read whole is sealed whole.
      threads.set(chat, guarded(() => page(0, 0), () => ({ has: () => true })));
    }
    return threads.get(chat);
  };
  return {
    read(chat, options) {
      return then(sealOf(baseChat(chat)), (seal) => {
        const ids = baseChat(chat) !== chat ? threadIdsOf(chat, seal) : null;
        return then(ids, (threadIds) => then(ledger.read(chat, options), (answer) => captures(sealedAnswer(answer, seal, { threadIds }))));
      });
    },
    ...(typeof ledger.chats === "function" ? { chats: (...args) => ledger.chats(...args) } : {}),
  };
}
