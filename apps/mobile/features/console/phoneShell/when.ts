/** When a note was last changed, in the few words a phone's row or line has room for (the mock of 2026-12-24). */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);
const daysAgo = (at: number, now: number) => Math.round((startOfDay(now) - startOfDay(at)) / DAY);
const clock = (at: number) => {
  const then = new Date(at);
  return `${then.getHours() % 12 || 12}:${String(then.getMinutes()).padStart(2, "0")} ${then.getHours() < 12 ? "AM" : "PM"}`;
};
const date = (at: number, now: number) => {
  const then = new Date(at);
  const day = `${then.toLocaleString("en-US", { month: "short" })} ${then.getDate()}`;
  return then.getFullYear() === new Date(now).getFullYear() ? day : `${day}, ${then.getFullYear()}`;
};

/** Under a day's own heading: the clock today and yesterday, then the weekday, then the date. */
export function underDay(at: number, now: number): string {
  const days = daysAgo(at, now);
  if (days <= 1) return clock(at);
  return days < 6 ? new Date(at).toLocaleString("en-US", { weekday: "short" }) : date(at, now);
}

/** With no heading over it, as a pinned note has none: how long ago, then the weekday, then the date. */
export function howLongAgo(at: number, now: number): string {
  const since = now - at;
  if (since < MINUTE) return "now";
  if (since < HOUR) return `${Math.floor(since / MINUTE)}m`;
  if (daysAgo(at, now) <= 0) return `${Math.floor(since / HOUR)}h`;
  return underDay(at, now) === clock(at) ? "Yesterday" : underDay(at, now);
}

/** "Changed today, 1:05 PM", under an open note's name. */
export function changedWords(at: number, now: number): string {
  const days = daysAgo(at, now);
  if (days <= 1) return `Changed ${days <= 0 ? "today" : "yesterday"}, ${clock(at)}`;
  return `Changed ${date(at, now)}`;
}
