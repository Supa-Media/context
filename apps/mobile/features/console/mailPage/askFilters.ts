/**
 * The inbox filters of the approved position-mail mock (SUPA-234, `brief.md#mocks`): Unread, Needs action and Waiting
 * on others, a row under the shipped tabs (All / Owed / Mail / Comments / Subscribed), which stay the top-level views.
 * The Product lead's ruling (pos-20, 2026-12-22T15:13Z, `inbox/mail/direct/pos-20--pos-23.md`) maps them:
 *
 * - **Needs action**: asks the reader owes, the same data as Owed;
 * - **Waiting on others**: asks the reader sent that are still open;
 * - **Unread**: messages the reader has not read.
 *
 * "The reader" is the reader by name and every seat they hold now (`positionNames.ts` `seatActorOf`): an ask to
 * `role:pos-1` is the reader's to answer while the reader holds that seat. Pure: no React.
 */

import { isMe, type Conversation } from "./model";
import { seatActorOf } from "./positionNames";

export type AskFilter = "unread" | "action" | "others";

export const ASK_FILTERS: readonly { readonly id: AskFilter; readonly label: string }[] = [
  { id: "unread", label: "Unread" },
  { id: "action", label: "Needs action" },
  { id: "others", label: "Waiting on others" },
];

/** Whether a mail name is the reader: their own name, or a seat they hold now. */
export function isMine(name: string | null | undefined, me: string | undefined): boolean {
  if (name === null || name === undefined || name === "") return false;
  if (isMe(name, me)) return true;
  const actor = seatActorOf(name);
  return actor !== null && isMe(actor, me);
}

/** An inbox row under a filter: its open ask (`waiting`) says who owes it and who asked; `fresh` is unread. */
export function conversationShown(conversation: Pick<Conversation, "fresh" | "waiting" | "waitingOn">, filter: AskFilter | null, me: string | undefined): boolean {
  if (filter === null) return true;
  if (filter === "unread") return conversation.fresh;
  const waiting = conversation.waiting ?? null;
  if (waiting === null) return false;
  const owed = conversation.waitingOn === "You" || isMine(waiting.to, me);
  return filter === "action" ? owed : !owed && isMine(waiting.from, me);
}

/** One line of a conversation, and its thread's state when it opens one. */
export interface FilteredLine {
  readonly from: string;
  readonly at: string;
}
export interface LineThread {
  readonly kind: "ask" | "note";
  readonly state: "open" | "waiting" | "answered" | "closed";
  readonly from: string;
  readonly waitingOn: string | null;
}

/**
 * A line in a conversation under a filter. `seenAt` is the reader's last look before this one opened it (`model.ts`
 * `Seen`): a line from someone else after it is unread. A thread's line is the reader's to act on while it waits on them.
 */
export function lineShown(line: FilteredLine, thread: LineThread | undefined, filter: AskFilter | null, me: string | undefined, seenAt: string | undefined): boolean {
  if (filter === null) return true;
  if (filter === "unread") return !isMine(line.from, me) && line.at > (seenAt ?? "");
  if (thread === undefined || thread.kind !== "ask" || thread.state !== "waiting") return false;
  const owed = isMine(thread.waitingOn, me);
  return filter === "action" ? owed : !owed && isMine(thread.from, me);
}

/** What a filter says when nothing is under it. */
export function emptyFilterWords(filter: AskFilter): string {
  return filter === "unread" ? "Nothing unread here." : filter === "action" ? "Nothing here needs your answer." : "Nothing you asked is still open.";
}
