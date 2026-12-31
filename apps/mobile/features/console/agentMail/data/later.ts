/** Asks the reader put off: the times offered, the words for when one is back, and its move out of the list and in again. Pure. */

import type { HeldAsks, MailState } from "./held";
import type { AskRow } from "./types";
import { clockAt, dayAt } from "./words";

export const NOT_LATER = "That didn’t move to Later. Try again in a moment.";
export const NOT_BACK = "That didn’t come back. Try again in a moment.";

const HOUR = 60 * 60 * 1000;
const MORNING = 9;
const EVENING = 18;

export type LaterPick = "later:hour" | "later:evening" | "later:tomorrow" | "later:monday";

/** The times offered, in the reader's own zone. This evening goes once it is under an hour away. */
export function laterTimes(now: number): { id: LaterPick; label: string; until: number }[] {
  const today = new Date(now);
  const at = (days: number, hour: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, hour).getTime();
  const evening = at(0, EVENING);
  // Next week is Monday; on a Sunday that is tomorrow, so it is the Monday after.
  const toMonday = (8 - today.getDay()) % 7 || 7;
  return [
    { id: "later:hour", label: "In an hour", until: now + HOUR },
    ...(evening - now > HOUR ? [{ id: "later:evening" as const, label: "This evening", until: evening }] : []),
    { id: "later:tomorrow", label: "Tomorrow morning", until: at(1, MORNING) },
    { id: "later:monday", label: "Next week", until: at(toMonday === 1 ? 8 : toMonday, MORNING) },
  ];
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The day it is back: "" today, then "tomorrow", the weekday inside a week, and the date past it. */
function dayBack(at: string, now: number): string {
  const [date, today] = [new Date(at), new Date(now)];
  const days = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / (24 * HOUR));
  return days <= 0 ? "" : days === 1 ? "tomorrow" : days < 7 ? WEEKDAYS[date.getDay()]! : dayAt(at, now);
}

/** "Comes back tomorrow at 9:00 AM." */
export function backWords(at: string, now: number): string {
  const day = dayBack(at, now);
  return `Comes back ${day === "" ? "" : `${day} `}at ${clockAt(at)}.`;
}
/** Beside its row: "Tomorrow", or the clock today. */
export function backDay(at: string, now: number): string {
  const day = dayBack(at, now);
  return day === "" ? clockAt(at) : `${day[0]!.toUpperCase()}${day.slice(1)}`;
}

const two = (value: number) => String(value).padStart(2, "0");
/** What a date and time field holds for this moment, in the reader's own zone. */
export function fieldTime(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** The first of them to come back, an ask or a whole topic, in milliseconds, or null. */
export const firstBack = ({ asks, threads }: Pick<MailState, "asks" | "threads">): number | null => {
  const times = [...(asks.sections?.later ?? []), ...Object.values(threads).flatMap(({ open }) => open.rows ?? [])].flatMap((row) => (row.back_at == null ? [] : [Date.parse(row.back_at)]));
  return times.length === 0 ? null : Math.min(...times);
};

/** One of the reader's own moved to Later until then, or with null back to their turn, and the count with it. */
export function moveLater(asks: HeldAsks, ask: string, until: number | null): HeldAsks {
  const { sections, counts } = asks;
  const row = sections === null ? undefined : [...sections.you, ...sections.later].find((each) => each.ask === ask);
  if (sections === null || row === undefined) return asks;
  const others = <T extends { ask: string }>(rows: readonly T[]) => rows.filter((each) => each.ask !== ask);
  const you = until === null ? [...others(sections.you), { ...row, back_at: null }] : others(sections.you);
  const later = until === null ? others(sections.later) : [...others(sections.later), { ...row, back_at: new Date(until).toISOString() }];
  return { ...asks, sections: { ...sections, you, later }, counts: counts && { ...counts, you: Math.max(0, counts.you + you.length - sections.you.length) } };
}

/** The chat this ask of the reader's is in, and whether any ask in it is their turn; null for one in no chat. */
export function turnIn({ sections }: HeldAsks, ask: string): { chat: string; mine: boolean } | null {
  const chat = [...(sections?.you ?? []), ...(sections?.later ?? [])].find((row) => row.ask === ask)?.chat ?? null;
  return chat === null ? null : { chat, mine: sections!.you.some((each) => each.chat === chat) };
}

/** What the reader has to answer, put off or not, by the thread it was asked in. */
export const turnsOf = ({ sections }: HeldAsks): ReadonlyMap<string, AskRow> =>
  new Map([...(sections?.you ?? []), ...(sections?.later ?? [])].flatMap((row) => (row.thread === null || row.settles === false ? [] : [[row.thread, row] as const])));
