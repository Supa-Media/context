/**
 * An ask's due time, read from its own words (`projects/agent-mail-v2`, change 4: "sent > seen > accepted > done, with
 * an owner and a due time (ET)"). Only a plain "by …" is read: "by 3 PM", "by 9:30 am ET", "by Sun 9 AM", "by
 * tomorrow 8 AM", "by noon". Times are Eastern, the team's clock. A time already past on the day it names, with no day
 * said, is the next day's. Anything else has no due time, and the ask is still kept: its seen limit does not need one.
 */

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const ZONE = "America/New_York";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Eastern wall-clock parts of `ms`: `{year, month, day, weekday, hour, minute}`. */
function easternParts(ms) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: ZONE, year: "numeric", month: "numeric", day: "numeric", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" })
      .formatToParts(new Date(ms))
      .map((part) => [part.type, part.value]),
  );
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), weekday: DAYS.indexOf(String(parts.weekday).slice(0, 3).toLowerCase()), hour: Number(parts.hour) % 24, minute: Number(parts.minute) };
}

/** The instant an Eastern wall-clock time names: the offset found from the instant itself, so DST is right. */
function easternInstant(year, month, day, hour, minute) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  for (const offsetHours of [4, 5]) {
    const at = guess + offsetHours * 60 * 60 * 1000;
    const back = easternParts(at);
    if (back.hour === hour && back.minute === minute && back.day === day) return at;
  }
  return guess + 5 * 60 * 60 * 1000;
}

const BY = /\bby\s+(?:(today|tonight|tomorrow|sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?)\.?,?\s+)?(?:(noon|midnight)|(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.))(?:\s*(?:et|est|edt)\b)?/i;

/**
 * The due time `text` names, as ms, read against `at` (when the ask was sent); null when it names none.
 *
 * @param {string} text
 * @param {number} at
 */
export function askDueAt(text, at) {
  if (typeof text !== "string" || !Number.isFinite(at)) return null;
  const match = BY.exec(text);
  if (match === null) return null;
  const [, dayWord, named, hourText, minuteText, meridiem] = match;
  let hour;
  let minute = 0;
  if (named !== undefined) {
    hour = named.toLowerCase() === "noon" ? 12 : 0;
  } else {
    hour = Number(hourText);
    minute = minuteText === undefined ? 0 : Number(minuteText);
    if (hour < 1 || hour > 12 || minute > 59) return null;
    const pm = meridiem.toLowerCase().startsWith("p");
    hour = (hour % 12) + (pm ? 12 : 0);
  }
  const sent = easternParts(at);
  let addDays = 0;
  const day = dayWord?.toLowerCase();
  if (day === "tomorrow") addDays = 1;
  else if (day !== undefined && day !== "today" && day !== "tonight") addDays = (DAYS.indexOf(day.slice(0, 3)) - sent.weekday + 7) % 7;
  // Midnight names the end of the day it is said on.
  if (named?.toLowerCase() === "midnight") addDays += 1;
  const base = new Date(Date.UTC(sent.year, sent.month - 1, sent.day + addDays));
  let due = easternInstant(base.getUTCFullYear(), base.getUTCMonth() + 1, base.getUTCDate(), hour, minute);
  // "by 3 PM" said at 4 PM, or "by Sat 9 AM" said Saturday at 10 AM, is the next one.
  if (due <= at) due = day === undefined || day === "today" || day === "tonight" ? due + DAY_MS : due + 7 * DAY_MS;
  return due;
}

/** `ms` as an Eastern 12-hour time, e.g. "Sun 9:00 AM ET". */
export function easternLabel(ms) {
  if (!Number.isFinite(ms)) return "";
  return `${new Intl.DateTimeFormat("en-US", { timeZone: ZONE, weekday: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(ms))} ET`;
}
