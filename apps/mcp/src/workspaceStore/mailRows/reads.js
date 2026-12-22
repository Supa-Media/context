/**
 * Agent Mail's reads (SUPA-292, "Load mail fast for the page and bots"): chats, threads, one thread, asks and
 * search, each at most `PAGE` items and a `next` (`schema.js`), each filtered by `visibleNotes` before anything is
 * counted (`seams.js`).
 *
 *   ws.mailrows.ask { ask: "chats" | "threads" | "thread" | "asks" | "search", …, next? } → { served, … }
 *
 * The base holds only the shape. Until the reads land, every ask answers `{served: false}` and the caller falls
 * back to what it did before.
 */

export const MAIL_ROW_ASKS = Object.freeze(["chats", "threads", "thread", "asks", "search"]);

export function serveMailRowAsk(_store, _fields, _judge) {
  return { served: false };
}

/**
 * How many asks wait, for the number on the Asks circle and the live update's `{ t: "asks" }` frame: counted one
 * way, here. `{ you, directs, team }` for the judged reader.
 */
export function askCounts(_store, _judge) {
  return { you: 0, directs: 0, team: 0 };
}
