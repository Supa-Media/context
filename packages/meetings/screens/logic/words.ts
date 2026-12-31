/** Meetings in words. Every function takes its clock, so a page and its test agree on what today is. */

const DAY = 24 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** How long a meeting was, read once in a line: `41 min`, `1 h 04`. */
export function lengthWords(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

/** The running clock: `41:06`, `1:02:11`. */
export function clockWords(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const [hours, minutes, seconds] = [Math.floor(total / 3600), Math.floor(total / 60) % 60, String(total % 60).padStart(2, "0")];
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}` : `${minutes}:${seconds}`;
}

const timeOf = (at: Date, locale?: string) => at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });

/**
 * When a meeting was: `Today, 10:02 AM`, `Yesterday`, `Tue`, `Dec 15`, `Dec 2025`. A bare `YYYY-MM-DD` is that day where
 * the reader is, never UTC midnight, which is the evening before anywhere west of Greenwich.
 */
export function whenWords(when: string, now: number, locale?: string): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(when);
  const at = day === null ? new Date(when) : new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  if (!Number.isFinite(at.getTime())) return "";
  const today = new Date(now).setHours(0, 0, 0, 0);
  if (at.getTime() >= today) return day === null ? `Today, ${timeOf(at, locale)}` : "Today";
  if (at.getTime() >= today - DAY) return "Yesterday";
  if (at.getTime() >= today - 6 * DAY) return DAYS[at.getDay()]!;
  const month = MONTHS[at.getMonth()]!;
  return at.getFullYear() === new Date(now).getFullYear() ? `${month} ${at.getDate()}` : `${month} ${at.getFullYear()}`;
}

/** The same where there is less room: today's by the time alone. */
export const shortWhen = (when: string, now: number, locale?: string): string => whenWords(when, now, locale).replace(/^Today, /, "");

/** When a meeting on the calendar starts: `Now`, `In 4 min`, `2:00 PM`. */
export function startWords(meeting: { readonly startsAt: string; readonly endsAt: string }, now: number, locale?: string): string {
  const start = Date.parse(meeting.startsAt);
  if (now >= start && now < Date.parse(meeting.endsAt)) return "Now";
  const minutes = Math.round((start - now) / 60_000);
  return minutes > 0 && minutes <= 60 ? `In ${minutes} min` : timeOf(new Date(start), locale);
}
