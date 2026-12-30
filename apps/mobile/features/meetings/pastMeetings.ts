export { folderLabel, isPastMeeting, meetingsFromNotes, namedAsMeeting, newestMeetings, type PastMeeting } from "@context/meetings/directory";

const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * The short column a past row leads with: a time today, "Yesterday", a
 * weekday this week, a date before that. A bare `YYYY-MM-DD` is read as that
 * local day rather than UTC midnight, which would be the evening before
 * anywhere west of Greenwich.
 */
export function pastWhenLabel(when: string, now: number, locale?: string): string {
  const bare = /^(\d{4})-(\d{2})-(\d{2})$/.exec(when);
  const at = bare ? new Date(Number(bare[1]), Number(bare[2]) - 1, Number(bare[3])).getTime() : Date.parse(when);
  if (!Number.isFinite(at)) return "";
  const date = new Date(at);
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  if (at >= today) {
    return bare ? "Today" : date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  }
  if (at >= today - DAY_MS) return "Yesterday";
  if (at >= today - 6 * DAY_MS) return DAYS[date.getDay()];
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return sameYear ? `${MONTHS[date.getMonth()]} ${date.getDate()}` : `${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}
