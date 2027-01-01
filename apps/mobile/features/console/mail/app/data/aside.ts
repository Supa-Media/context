/**
 * Topics the reader put aside, whoever they wait on (Dev2, 2026-12-30): off until a time, or archived until somebody
 * writes in one. An archived topic is in the chat's Done for this reader alone. Pure moves on what the store holds.
 */

import type { ChatThreads, HeldAsks } from "./held";
import { moveLater } from "./later";
import type { ThreadRow } from "./types";

/** Until then in milliseconds, until somebody writes, or with null back. */
export type Aside = number | "reply" | null;

export const NOT_ASIDE = "Try again in a moment.";

/** How a topic is put aside now. */
export const asideOf = (row: Pick<ThreadRow, "archived" | "back_at"> | null | undefined): Aside => (row?.archived === true ? "reply" : row?.back_at == null ? null : Date.parse(row.back_at));

export function setAside<T extends ThreadRow>(row: T, to: Aside): T {
  const { archived: _archived, back_at: _back, ...rest } = row;
  return { ...rest, ...(to === "reply" ? { archived: true as const, unread: false } : to === null ? {} : { back_at: new Date(to).toISOString() }) } as T;
}

const newest = (a: ThreadRow, b: ThreadRow) => b.last_at.localeCompare(a.last_at);

/**
 * One topic put aside in a chat's lists, or brought back. One already there stays as it is, so this can be done again
 * over a fresh read. `kept` is its row where it was archived before Done was read, which holds none to bring back.
 */
export function moveAside(chat: ChatThreads, thread: string, to: Aside, kept?: ThreadRow): ChatThreads {
  const { open, closed } = chat;
  const isIt = (each: ThreadRow) => each.thread === thread;
  const others = (each: ThreadRow) => each.thread !== thread;
  const inOpen = open.rows?.find(isIt);
  const inDone = closed.rows?.find((each) => isIt(each) && each.archived === true) ?? kept;
  if (to === "reply") {
    if (inOpen === undefined) return chat;
    const rows = closed.rows === null ? null : [...closed.rows.filter(others), setAside(inOpen, to)].sort(newest);
    return { ...chat, closedCount: chat.closedCount + 1, open: { ...open, rows: open.rows!.filter(others) }, closed: { ...closed, rows } };
  }
  if (inOpen !== undefined) return { ...chat, open: { ...open, rows: open.rows!.map((each) => (isIt(each) ? setAside(each, to) : each)) } };
  if (inDone === undefined) return chat;
  return {
    ...chat,
    closedCount: Math.max(0, chat.closedCount - 1),
    open: { ...open, rows: open.rows === null ? null : [...open.rows, setAside(inDone, to)].sort(newest) },
    closed: { ...closed, rows: closed.rows?.filter(others) ?? null },
  };
}

/** The reader's own ask in that topic: off its list until a time, and on it otherwise. An archived topic's ask still waits on them. */
export function asksAside(asks: HeldAsks, thread: string, to: Aside): HeldAsks {
  const row = [...(asks.sections?.you ?? []), ...(asks.sections?.later ?? [])].find((each) => each.thread === thread && each.settles !== false);
  if (row === undefined || (typeof to !== "number" && row.back_at == null)) return asks;
  return moveLater(asks, row.ask, typeof to === "number" ? to : null);
}
