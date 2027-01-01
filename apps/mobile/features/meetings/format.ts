import type { MeetingSource } from "./protocol";

/**
 * Turning a meeting into the words on a row.
 *
 * Pure, and every function takes its clock: "Earlier today" is a claim about
 * the reader's day, and a module that read `Date.now()` would be untestable at
 * exactly the boundaries that matter — a meeting at 23:58, a session that
 * started yesterday and is still running, the first minute after midnight.
 *
 * The strings here are the mockup's, kept in one file so the list, the live
 * screen and the persistent bar cannot drift into three vocabularies for one
 * state. `console/format.ts` is the same idea for the console.
 */

/* ------------------------------- durations ------------------------------- */

/**
 * The running clock: `41:06`, `1:02:11`.
 *
 * Colon-separated and zero-padded from the right, because it is read as a
 * *timer* — the eye tracks the last two digits changing — and because it is set
 * in the tabular monospace face so the row does not jitter every second.
 * Hours appear only when there are hours.
 */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  const mm = hours > 0 ? String(minutes).padStart(2, "0") : String(minutes);
  return hours > 0
    ? `${hours}:${mm}:${String(seconds).padStart(2, "0")}`
    : `${mm}:${String(seconds).padStart(2, "0")}`;
}

/**
 * The settled length: `41 min`, `1 h 04`.
 *
 * A different format from `clock` on purpose. A finished meeting's length is
 * read once, in prose, beside a time and an attendee count — seconds are noise
 * there, and `41:06` in a sentence reads as a time of day.
 */
export function duration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ${String(minutes % 60).padStart(2, "0")}`;
}

/**
 * How long ago a meeting stopped, in the bar's words: `ended 4 min ago`.
 *
 * Empty for a time that will not parse, the rule `startsIn` follows: a line
 * that cannot say something true says nothing.
 */
export function endedAgo(iso: string | null, now: number): string {
  const at = iso === null ? Number.NaN : Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const ms = Math.max(0, now - at);
  if (ms < 60_000) return "ended just now";
  return `ended ${duration(ms)} ago`;
}

/* --------------------------------- times --------------------------------- */

/**
 * A time of day, in the reader's own locale.
 *
 * `Intl` rather than a hand-rolled 12-hour clock: the mockup shows `7:43 PM`
 * because it was drawn in an English locale, and hardcoding that would print an
 * afternoon meeting as `7:43 PM` to somebody whose phone has said `19:43` for
 * their whole life. The mockup is the design, not the locale.
 *
 * `locale` is an argument so a test is not at the mercy of the machine it runs
 * on — the same reason the clock is.
 */
export function timeOfDay(iso: string, locale?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

/** `Tue 1 Sep` — the heading over a previous day's meetings. */
export function dayHeading(iso: string, locale?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });
}

const SOURCE_LABELS: Record<MeetingSource["kind"], string> = {
  "in-person": "In person",
  zoom: "Zoom",
  meet: "Google Meet",
  teams: "Teams",
  "slack-huddle": "Slack huddle",
  webex: "Webex",
  discord: "Discord",
  facetime: "FaceTime",
  phone: "Phone",
  unknown: "Unknown",
};

/**
 * What the note calls the source.
 *
 * A `Record` over the protocol's union rather than a `switch` with a default,
 * so a `kind` added to `protocol.js` is a compile error here — the alternative
 * is a new platform silently rendering as "Unknown" on every row.
 */
export function sourceLabel(source: MeetingSource): string {
  return SOURCE_LABELS[source.kind] ?? SOURCE_LABELS.unknown;
}
