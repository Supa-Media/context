/**
 * A reader's "comments for you" list, read in the workspace object (`ws.comments.inbox`): their items
 * (`commentPings.js`) with each note's path now and, only for a note this reader may open, the quoted words and the
 * comment, read out of the note at this reader's own clearance. An item whose note the reader can no longer open is
 * left out entirely, so neither its words nor its existence reach them.
 *
 * Each item: `{noteId, path, thread, quote, text, from, at, reason, unread, overdue, via, textChanged, resolved}`.
 * `unread` until it is answered (a reply there by its holder, or the thread resolved), never by being listed.
 * `overdue` for a delegate's item routed for someone else and untouched for `DELEGATE_OVERDUE_MS`.
 * `position` on an item a position holds (`commentRoles.js`): `whos` names it only while this reader works it. Where the
 * reader holds an item of their own on the same thread too, or works two positions asked there, the thread is listed once.
 * `expects` where the four messages are on (`commentOwed.js`): `answer` while the holder owes one, `accept` while an answer
 * to their own ask waits for them, else null: an update, nothing owed.
 * `textChanged` when the quoted words are no longer in the note as they were quoted.
 * `untrusted` on an item whose note is a saved code result: the words it quotes are a stranger's (`privacy/strangerNotes.js`).
 */

import comments from "../../../../packages/shared/src/comments.cjs";
import { isCodeResult } from "../privacy/strangerNotes.js";
import { isRole } from "./commentRoleKeys.js";
import { DELEGATE_OVERDUE_MS, PING_REASONS, whoKey } from "./commentPings.js";
import { TAG_WORDS_SHOWN } from "./commentTags.js";
import { askReader, awaits, botOfTag, owes } from "./commentOwed.js";
import { fourMessagesHere } from "./mailRows/switch.js";

const { parseComments, MARKER_RE } = comments;

/** Items one list answers at most. */
export const MAX_LISTED = 100;
/** Quoted words a list shows at most. */
const QUOTE_SHOWN = 200;

const cut = (words, max) => (words.length > max ? `${words.slice(0, max)}…` : words);

/** The comment an item points at in `text` (by its key), or the thread's newest comment when that one is gone. */
function readThread(text, thread, commentKey, asksOf, names) {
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
    expects: expectsOf(asksOf?.(found) ?? null, names),
  };
}

/** What a thread waits for from one of `names`: `answer`, `accept` (an answer to their own ask), or null for neither. */
const expectsOf = (state, names) => (state === null ? null : owes(state, names) ? "answer" : awaits(state, names) ? "accept" : null);

/**
 * `whos`'s items, for a reader whose `sees(row)` judges each note. `filter`: `all` | `unread` | `mentions` |
 * `subscribed` (subscribed and following). `{items, counts: {total, unread, overdue}}`; counts are over every item the
 * reader may open, before `filter` and the cap.
 *
 * @param {{rows: any, objects: any}} store
 * @param {any} pings
 */
export function commentInbox(store, pings, whos, sees, { filter = "all", now = Date.now() } = {}) {
  const asksOf = store.sql && fourMessagesHere(store.sql) ? askReader({ botOf: (tag) => botOfTag(store.areaRoutines?.bots, tag), roles: store.commentRoles ?? null }) : null;
  const listed = [];
  const counts = { total: 0, unread: 0, overdue: 0 };
  for (const item of oncePerThread(pings.itemsOf(whos), whos)) {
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
    const text = body ? new TextDecoder().decode(body) : null;
    const read = text === null ? null : readThread(text, item.thread, item.commentKey, asksOf, [item.who, ...(item.via === null ? [] : [item.via])]);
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
      ...(asksOf === null ? {} : { expects: read?.expects ?? null }),
      ...(read !== null && isCodeResult(row.path, text) ? { untrusted: true } : {}),
      ...(item.who.startsWith("@") ? {} : isRole(item.who) ? { position: item.who.slice("role:".length) } : { bot: item.who }),
    });
  }
  return { items: listed, counts };
}

/**
 * A position's item beside the reader's own on the same thread is the same thread: the one still unread is listed, then
 * the one for the stronger reason, then the reader's own. A position's item whose newest comment is the reader's (an assistant asking the person it
 * assists) is not news to them.
 */
function oncePerThread(items, whos) {
  if (!items.some((item) => isRole(item.who))) return items;
  const mine = new Set(whos.map(whoKey));
  const best = new Map();
  const rank = (item) => (item.answeredAt === null ? 0 : 100) + 2 * PING_REASONS.indexOf(item.reason) + (isRole(item.who) ? 1 : 0);
  const others = [];
  for (const item of items) {
    if (isRole(item.who) && item.from !== null && mine.has(whoKey(item.from))) continue;
    const key = `${item.noteId}|${item.thread}`;
    const held = best.get(key);
    // Two items of the reader's own (a former handle's) are listed as they always were.
    if (held !== undefined && !isRole(item.who) && !isRole(held.who)) others.push(item);
    else if (held === undefined || rank(item) < rank(held)) best.set(key, item);
  }
  const kept = new Set([...best.values(), ...others]);
  return items.filter((item) => kept.has(item));
}

function matches(filter, item, unread) {
  if (filter === "unread") return unread;
  if (filter === "mentions") return item.reason === "mention" || item.reason === "answer";
  if (filter === "subscribed") return item.reason === "subscribed" || item.reason === "following";
  return true;
}
