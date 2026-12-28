/**
 * Reads asked for before anyone presses, a few at a time so they never hold up one that was pressed. Each is asked
 * once while it waits or runs. They cost requests and no access tokens: the page's one token carries them all.
 */

import type { Listed, MailState } from "./held";
import type { ChatRow, MailApi, SearchPage } from "./types";
import { orderMine } from "./words";

/** How many of the top rows of Asks and of the list are read before they are pressed. One read takes at most ten chats. */
export const AHEAD_ROWS = 8;
/** And how many threads, for the asks and for the chats of one thread: each is a read of its own, on every opening. */
export const AHEAD_THREADS = 5;

/** The threads and chats on top, asks first since the page opens on them. A chat not begun yet has nothing to read. */
export function nextReads({ asks, chats }: MailState): { threads: string[]; chats: string[] } {
  const waiting = orderMine(asks.sections?.you ?? []).flatMap((each) => (each.thread === null ? [] : [each.thread]));
  const rows = (chats.inbox.rows ?? []).filter((row: ChatRow) => row.last_at !== "").map((row) => row.chat);
  return { threads: waiting.slice(0, AHEAD_THREADS), chats: rows.slice(0, AHEAD_ROWS) };
}

const still = <T extends Listed<unknown>>(list: T): T => ({ ...list, loading: false, failed: false });
/** What the page held when it was closed, for opening it again: nothing is on its way, and nothing is new. */
export function resting(state: MailState): MailState {
  const each = <T>(of: Readonly<Record<string, T>>, change: (one: T) => T) => Object.fromEntries(Object.entries(of).map(([key, one]) => [key, change(one)]));
  return {
    ...state,
    chats: { inbox: still(state.chats.inbox), team: still(state.chats.team) },
    asks: still(state.asks),
    threads: each(state.threads, (one) => ({ ...one, open: still(one.open), closed: still(one.closed) })),
    mail: each(state.mail, (one) => ({ ...still(one), fresh: null })),
    updating: false,
    answered: false,
  };
}

/** Who can be written to, as New message lists them before a name is typed: the last answer, for its next opening. */
const names = new WeakMap<MailApi, SearchPage>();
export const everyone = {
  held: (api: MailApi) => {
    const page = names.get(api);
    return page === undefined ? null : { q: "", page };
  },
  keep: (api: MailApi, page: SearchPage) => void names.set(api, page),
};

/** Together, so a page's own read always finds a free connection. */
export const AHEAD_AT_ONCE = 2;

export class ReadAhead {
  private waiting: { name: string; read: () => Promise<void> }[] = [];
  private readonly known = new Set<string>();
  private running = 0;

  /** `soon` goes before what is already waiting: a pointer rests on it now. */
  ask(name: string, read: () => Promise<void>, soon = false): void {
    if (this.known.has(name)) {
      const at = soon ? this.waiting.findIndex((each) => each.name === name) : -1;
      if (at > 0) this.waiting.unshift(...this.waiting.splice(at, 1));
      return;
    }
    this.known.add(name);
    if (soon) this.waiting.unshift({ name, read });
    else this.waiting.push({ name, read });
    this.next();
  }
  /** Nothing waiting is asked any more. */
  stop(): void {
    for (const { name } of this.waiting) this.known.delete(name);
    this.waiting = [];
  }
  private next(): void {
    while (this.running < AHEAD_AT_ONCE && this.waiting.length > 0) {
      const { name, read } = this.waiting.shift()!;
      this.running += 1;
      void read()
        .catch(() => {})
        .finally(() => {
          this.running -= 1;
          this.known.delete(name);
          this.next();
        });
    }
  }
}
