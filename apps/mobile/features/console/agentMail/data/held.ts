/** What Agent Mail holds, as `MailStore` (`store.ts`) keeps it and the page draws it. */

import type { AskRow, AsksPage, ChatRow, MailPlace, MailView, MessageRow, OneThread, PeopleMap, SavedMail, ThreadRow } from "./types";

/** One list, as far as it has been read. `rows` is null until something is known. */
export interface Listed<T> {
  rows: T[] | null;
  next: string | null;
  loading: boolean;
  /** The last read of it did not answer. What was there stays. */
  failed: boolean;
}
export const nothing = <T>(): Listed<T> => ({ rows: null, next: null, loading: false, failed: false });

export interface ChatThreads {
  open: Listed<ThreadRow>;
  closed: Listed<ThreadRow>;
  closedCount: number;
  /** Threads begun offline, where the open ones have not been read (`outgoing.ts`). */
  unsent?: ThreadRow[];
}
export interface HeldThread extends Listed<MessageRow> {
  thread: OneThread | null;
  /** The first message that arrived while it was open, and how many. */
  fresh: { from: string; count: number } | null;
  /** What was written offline, where the thread has not been read (`outgoing.ts`). */
  unsent?: MessageRow[];
}
export type HeldAsks = Listed<AskRow> & { sections: Pick<AsksPage, "you" | "directs" | "team" | "later"> | null; counts: AsksPage["counts"] | null };

export interface MailState {
  people: PeopleMap;
  chats: Record<MailView, Listed<ChatRow>>;
  /** The chats the reader pinned, as the top row draws them (`pins.ts`). */
  pins: readonly ChatRow[];
  asks: HeldAsks;
  threads: Readonly<Record<string, ChatThreads>>;
  mail: Readonly<Record<string, HeldThread>>;
  /** By a note's path, the chat its mail is shown in: the last ones opened. */
  places: Readonly<Record<string, MailPlace>>;
  /** The saved copy is showing and the current one is on its way. */
  updating: boolean;
  /** The Inbox has been answered since the page opened: what it holds, nothing included, is so. */
  answered: boolean;
}

/** What a page starts with: the last answers kept, or nothing yet. */
export function startOf(kept: SavedMail | null): MailState {
  const from = <T>(rows: T[] | undefined): Listed<T> => ({ ...nothing<T>(), rows: rows ?? null });
  return {
    people: kept?.people ?? {},
    chats: { inbox: from(kept?.chats.inbox), team: from(kept?.chats.team) },
    pins: kept?.pins ?? [],
    asks: {
      ...nothing<AskRow>(),
      sections: kept?.asks === undefined ? null : { you: kept.asks.you, directs: kept.asks.directs, team: kept.asks.team, later: kept.asks.later ?? [] },
      counts: kept?.asks?.counts ?? null,
    },
    threads: {},
    mail: {},
    places: kept?.places ?? {},
    updating: kept !== null,
    answered: false,
  };
}

export const chatKey = (row: ChatRow) => row.chat;
export const threadKey = (row: ThreadRow) => row.thread;
export const messageKey = (row: MessageRow) => row.message;
export const askKey = (row: AskRow) => row.ask;
export const byTime = (rows: readonly MessageRow[]) => [...rows].sort((a, b) => a.at.localeCompare(b.at));
