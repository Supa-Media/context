/**
 * Mail written while offline, drawn where it will land: at the end of its thread, or as a thread of its own. Only a
 * drawing. What the store holds is what the server said, and these go when the server has them.
 *
 * Something the server refused answers nothing, so what it was answering still waits on the reader.
 */

import { excerptOf } from "@context/shared/src/texShared/mailThreads.cjs";
import { newGroupName, newGroupOf } from "./groups";
import type { ChatThreads, HeldThread, MailState } from "./store";
import type { ChatRow, MailParty, MessageRow, OneThread, Outgoing, PeopleMap, ThreadRow } from "./types";
import { orderChats } from "./words";

const WAITING = "waiting:";
/** The id a thread goes by until its first message is sent. */
export const waitingThread = (id: string): string => `${WAITING}${id}`;
export const waitingId = (thread: string): string | null => (thread.startsWith(WAITING) ? thread.slice(WAITING.length) : null);

const messageOf = (mail: Outgoing, me: string): MessageRow => ({
  message: waitingThread(mail.id),
  at: mail.at,
  from: me,
  to: "",
  kind: mail.thread === null ? "note" : "reply",
  text: mail.text,
  reply_to: null,
  unsent: { id: mail.id, problem: mail.problem, ...(mail.tabOnly === true ? { tabOnly: true as const } : {}), ...(newGroupOf(mail.chat) === null ? {} : { group: true as const }) },
});

/** A thread's row with this message as its last. */
function rowWith<T extends ThreadRow>(row: T, mail: Outgoing, me: string): T {
  if (mail.problem !== null) return { ...row, refused: true };
  // Asked again: what they said before answers none of it.
  const { progress: _said, ...held } = row;
  const answers = row.waiting_on === me || row.state === "closed";
  return { ...(held as T), ...(answers ? { state: "open" as const, waiting_on: null, since: null } : {}), last_at: mail.at, last_from: me, last_app: null, excerpt: excerptOf(mail.text), count: row.count + 1 };
}
const NO_ROWS = { rows: null, next: null, loading: false, failed: false };

export function withOutgoing(state: MailState, outgoing: readonly Outgoing[], me: string, sides: (chat: string, people: PeopleMap) => MailParty[]): MailState {
  if (outgoing.length === 0) return state;
  const mail: Record<string, HeldThread> = { ...state.mail };
  const threads: Record<string, ChatThreads> = { ...state.threads };
  let { asks } = state;
  let inbox = state.chats.inbox.rows;

  for (const each of outgoing) {
    const message = messageOf(each, me);
    const id = each.thread ?? message.message;
    const own: OneThread = { thread: id, chat: each.chat, note: "", topic: each.topic, state: "open", waiting_on: null, since: null, last_at: each.at, last_from: me, excerpt: excerptOf(each.text), count: 1, unread: false, closed_by: null, reason: null, refused: each.problem !== null };
    const held = each.thread === null ? { ...NO_ROWS, rows: [], thread: { ...own, count: 0 }, fresh: null } : mail[id];
    if (held !== undefined) {
      mail[id] = held.rows === null || held.thread === null ? { ...held, unsent: [...(held.unsent ?? []), message] } : { ...held, rows: [...held.rows, message], thread: rowWith(held.thread, each, me) };
    }

    const list = threads[each.chat] ?? { open: NO_ROWS, closed: NO_ROWS, closedCount: 0 };
    if (each.thread === null) threads[each.chat] = list.open.rows === null ? { ...list, unsent: [...(list.unsent ?? []), own] } : { ...list, open: { ...list.open, rows: [own, ...list.open.rows] } };
    else if (list.open.rows !== null) threads[each.chat] = { ...list, open: { ...list.open, rows: list.open.rows.map((row) => (row.thread === each.thread ? rowWith(row, each, me) : row)) } };

    if (each.problem === null && each.thread !== null && asks.sections !== null) {
      const you = asks.sections.you.filter((ask) => ask.thread !== each.thread);
      const gone = asks.sections.you.length - you.length;
      if (gone > 0) asks = { ...asks, sections: { ...asks.sections, you }, counts: asks.counts === null ? null : { ...asks.counts, you: Math.max(0, asks.counts.you - gone) } };
    }

    if (inbox === null) continue;
    const had = inbox.find((row) => row.chat === each.chat);
    const row: ChatRow = had ?? { chat: each.chat, with: sides(each.chat, state.people), title: newGroupName(each.chat), ...(newGroupOf(each.chat) === null ? {} : { group: { in: true } }), section: "others", last_at: each.at, waiting_on_you: false, unread: false };
    const answered = each.problem === null && row.waiting_on_you && asks !== state.asks && asks.sections?.you.every((ask) => ask.chat !== each.chat) === true;
    const now: ChatRow = { ...row, last_at: each.at, waiting_on_you: row.waiting_on_you && !answered, ...(each.problem === null ? {} : { refused: true }) };
    inbox = had === undefined ? [now, ...inbox] : inbox.map((other) => (other === had ? now : other));
  }
  return { ...state, mail, threads, asks, chats: { ...state.chats, inbox: { ...state.chats.inbox, rows: inbox === null ? null : orderChats(inbox) } } };
}
