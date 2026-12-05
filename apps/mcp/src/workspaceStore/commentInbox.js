/**
 * A reader's "comments for you" list, read in the workspace object (`ws.comments.inbox`): their items
 * (`commentPings.js`) with each note's path now and, only for a note this reader may open, the quoted words and the
 * comment, read out of the note at this reader's own clearance. An item whose note the reader can no longer open is
 * left out entirely, so neither its words nor its existence reach them.
 *
 * Each item: `{noteId, path, thread, quote, text, from, at, reason, unread, overdue, via, textChanged, resolved}`.
 * `unread` until it is answered (a reply there by its holder, or the thread resolved), never by being listed.
 * `overdue` for a delegate's item routed for someone else and untouched for `DELEGATE_OVERDUE_MS`.
 * `textChanged` when the quoted words are no longer in the note as they were quoted.
 */

import comments from "../../../../packages/shared/src/comments.cjs";
import { DELEGATE_OVERDUE_MS } from "./commentPings.js";
import { TAG_WORDS_SHOWN } from "./commentTags.js";

const { parseComments, MARKER_RE } = comments;

/** Items one list answers at most. */
export const MAX_LISTED = 100;
/** Quoted words a list shows at most. */
const QUOTE_SHOWN = 200;

const cut = (words, max) => (words.length > max ? `${words.slice(0, max)}…` : words);

/** The comment an item points at in `text` (by its key), or the thread's newest comment when that one is gone. */
function readThread(text, thread, commentKey) {
  const parsed = parseComments(text);
  const found = parsed.threads.find((each) => each.id === thread);
  if (found === undefined) return null;
  const said = found.events.filter((event) => event.kind === "comment");
  const exact = said.find((event) => `${thread}|${event.author}|${event.at}` === commentKey);
  const comment = exact ?? said[said.length - 1] ?? null;
  const anchor = parsed.anchors.get(thread);
  const anchored = anchor === undefined ? null : text.slice(anchor.from, anchor.to).replace(new RegExp(MARKER_RE.source, "g"), "");
  return {
    quote: cut(String(found.quote ?? ""), QUOTE_SHOWN),
    text: comment === null ? "" : cut(String(comment.text ?? ""), TAG_WORDS_SHOWN),
    from: comment === null ? null : String(comment.author ?? ""),
    textChanged: anchored === null || anchored !== found.quote,
    resolved: found.status === "resolved",
  };
}

/**
 * `whos`'s items, for a reader whose `sees(row)` judges each note. `filter`: `all` | `unread` | `mentions` |
 * `subscribed` (subscribed and following). `{items, counts: {total, unread, overdue}}`; counts are over every item the
 * reader may open, before `filter` and the cap.
 *
 * @param {{rows: any, objects: any}} store
 * @param {any} pings
 */
export function commentInbox(store, pings, whos, sees, { filter = "all", now = Date.now() } = {}) {
  const listed = [];
  const counts = { total: 0, unread: 0, overdue: 0 };
  for (const item of pings.itemsOf(whos)) {
    const row = store.rows.byNoteId(item.noteId);
    if (row === null || typeof row?.path !== "string") {
      pings.drop(item.who, item.noteId);
      continue;
    }
    if (!sees(row)) continue;
    const unread = item.answeredAt === null;
    const overdue = unread && item.via !== null && now - item.at >= DELEGATE_OVERDUE_MS;
    counts.total += 1;
    if (unread) counts.unread += 1;
    if (overdue) counts.overdue += 1;
    if (!matches(filter, item, unread) || listed.length >= MAX_LISTED) continue;
    const key = row.storageKey ?? `notes/${item.noteId}.md`;
    const body = store.objects.get(key)?.body;
    const read = body ? readThread(new TextDecoder().decode(body), item.thread, item.commentKey) : null;
    listed.push({
      noteId: item.noteId,
      path: row.path,
      thread: item.thread,
      quote: read?.quote ?? "",
      text: read?.text ?? "",
      from: read?.from ?? item.from,
      at: item.at,
      reason: item.reason,
      unread,
      overdue,
      via: item.via,
      textChanged: read === null ? true : read.textChanged,
      resolved: read?.resolved === true,
      ...(item.who.startsWith("@") ? {} : { bot: item.who }),
    });
  }
  return { items: listed, counts };
}

function matches(filter, item, unread) {
  if (filter === "unread") return unread;
  if (filter === "mentions") return item.reason === "mention";
  if (filter === "subscribed") return item.reason === "subscribed" || item.reason === "following";
  return true;
}
