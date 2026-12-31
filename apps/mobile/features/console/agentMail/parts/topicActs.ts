/** What is done to a chat's topics from their rows and the bar, and which of them are the reader's turn. */

import { useEffect, useMemo } from "react";
import { firstBack, turnsOf } from "../data/later";
import type { Aside } from "../data/aside";
import type { MailState } from "../data/held";
import type { MailStore } from "../data/store";
import type { Ends } from "../data/ends";
import type { AskRow } from "../data/types";
import type { AskActs } from "./useAskActs";

type Turns = ReadonlyMap<string, AskRow>;

/** The asks that wait on the reader, by thread; one put off, and a whole topic, is read again as its time comes. */
export function useTurns(store: MailStore, { asks, threads }: Pick<MailState, "asks" | "threads">, clock: () => number = Date.now): Turns {
  const backAt = useMemo(() => firstBack({ asks, threads }), [asks, threads]);
  useEffect(() => {
    if (backAt === null) return;
    // A little after, so the server's clock says so too. A timer longer than this many milliseconds fires at once.
    const timer = setTimeout(() => void store.dueAgain(), Math.min(Math.max(backAt - clock(), 0) + 1_000, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [backAt, clock, store]);
  return useMemo(() => turnsOf(asks), [asks]);
}

/** Done, Later and Archive say at the page's foot what came of them; Mark as unread answers why some were not, or null. */
export const topicActs = (store: MailStore, acts: AskActs, picks: { clear(): void }, chat: string) => ({
  onDone: (which: readonly string[], how: Ends) => {
    picks.clear();
    acts.markDone(which, chat, chat, how);
  },
  onUnread: async (which: readonly string[]) => {
    picks.clear();
    return (await Promise.all(which.map((thread) => store.unread(chat, thread)))).find((each) => each !== null) ?? null;
  },
  onAside: (which: readonly string[], to: Aside, was?: Aside) => {
    picks.clear();
    acts.aside(which, to, chat, { was });
  },
});
