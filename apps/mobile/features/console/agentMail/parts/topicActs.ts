/** What is done to a chat's topics from their rows and the bar, and which of them are the reader's turn. */

import { useEffect, useMemo } from "react";
import { firstBack, turnsOf } from "../data/later";
import type { HeldAsks, MailStore } from "../data/store";
import type { AskRow } from "../data/types";
import type { AskActs } from "./useAskActs";

type Turns = ReadonlyMap<string, AskRow>;

/** The asks that wait on the reader, by thread; one put off is read again as its time comes. */
export function useTurns(store: MailStore, asks: HeldAsks, clock: () => number = Date.now): Turns {
  const backAt = firstBack(asks);
  useEffect(() => {
    if (backAt === null) return;
    // A little after, so the server's clock says so too. A timer longer than this many milliseconds fires at once.
    const timer = setTimeout(() => void store.backAgain(), Math.min(Math.max(backAt - clock(), 0) + 1_000, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [backAt, clock, store]);
  return useMemo(() => turnsOf(asks), [asks]);
}

/** Each answers why some of them were not, in words, or null; Later says so at the page's foot instead. */
export const topicActs = (store: MailStore, acts: AskActs, picks: { clear(): void }, chat: string, turns: Turns) => ({
  onDone: async (which: readonly string[]) => {
    const problems = (await Promise.all(which.map((thread) => store.close(thread)))).filter((each) => each !== null);
    picks.clear();
    // A topic never opened names no chat to the store, so its list is read again here.
    void store.readThreads(chat);
    return problems.length === 0 ? null : which.length === 1 ? problems[0]! : `${problems.length} of ${which.length} were not marked done: ${problems[0]}`;
  },
  onUnread: async (which: readonly string[]) => {
    picks.clear();
    return (await Promise.all(which.map((thread) => store.unread(chat, thread)))).find((each) => each !== null) ?? null;
  },
  onLater: (which: readonly string[], until: number | null) => {
    picks.clear();
    const asks = which.flatMap((thread) => turns.get(thread) ?? []);
    if (asks.length > 0) acts.later(asks, until, chat);
  },
});
