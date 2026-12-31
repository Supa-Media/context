/**
 * A due time as people write it: `2026-12-05 2:10 PM ET`, or a day alone. A time that names its own zone
 * (`2026-12-05T19:10:00Z`, `+00:00`, `UTC`) is read in that one. Words that are no date (`after review`,
 * `Sun Dec 6`) are no due time, never guessed.
 */

/** Where a due time that names no zone is read: the workspace's people write times in Eastern Time. */
const WORKSPACE_ZONE = "America/New_York";

const DUE = /^\s*(\d{4})-(\d{2})-(\d{2})(?:([ T]+)(\d{1,2})(?::(\d{2})(?::\d{2}(?:\.\d+)?)?)?\s*([AaPp][Mm])?)?(?:\s*(?:ET|EST|EDT))?(?:\b|(?=[Zz]))/;
/** A zone named right after the time: `Z`, `UTC`, `GMT`, or an offset written against it (`+00:00`, `-0500`). */
const ZONE_AFTER = /^(?:\s*(?:Z|UTC|GMT)\b|([+-])(\d{2}):?(\d{2})(?!\d))/i;

/** One formatter a zone: making one costs far more than using it, and a check-in reads a due time for each project. */
const clocks = new Map();
function clockOf(zone) {
  if (!clocks.has(zone)) clocks.set(zone, new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }));
  return clocks.get(zone);
}

/** Minutes `zone` is ahead of UTC at `ms` (negative west of Greenwich). */
function zoneOffsetMinutes(ms, zone) {
  const parts = Object.fromEntries(
    clockOf(zone)
      .formatToParts(new Date(ms))
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute);
  return Math.round((asUtc - Math.floor(ms / 60000) * 60000) / 60000);
}

/** The instant a wall-clock time in `zone` names. */
function zonedInstant(year, month, day, hour, minute, zone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const first = guess - zoneOffsetMinutes(guess, zone) * 60000;
  return guess - zoneOffsetMinutes(first, zone) * 60000;
}

/** Minutes ahead of UTC that the words after a time name, or null when they name no zone. */
function namedOffsetMinutes(rest, gap) {
  const found = ZONE_AFTER.exec(rest);
  if (found === null) return null;
  const [, sign, hours, minutes] = found;
  if (sign === undefined) return 0;
  // `10:00-1100` after a space is a range of times, not an offset; ISO's `T` form is never a range.
  if (sign === "-" && !gap.includes("T")) return null;
  return (sign === "-" ? -1 : 1) * (Number(hours) * 60 + Number(minutes));
}

/**
 * The instant a due time names, or null when it names no date. A day alone is due at its end (11:59 PM); a time with
 * no AM or PM is read on the 24-hour clock. A time followed by `Z`, `UTC`, `GMT` or an offset is read in that zone,
 * not in `zone`.
 */
function parseDue(words, zone = WORKSPACE_ZONE) {
  const match = DUE.exec(String(words ?? ""));
  if (match === null) return null;
  const [, y, mo, d, gap, h, mi, half] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  let hour = 23;
  let minute = 59;
  if (h !== undefined) {
    hour = Number(h);
    minute = mi === undefined ? 0 : Number(mi);
    if (half !== undefined) {
      if (hour < 1 || hour > 12) return null;
      hour = (hour % 12) + (half.toLowerCase() === "pm" ? 12 : 0);
    }
    if (hour > 23 || minute > 59) return null;
  }
  const offset = h === undefined ? null : namedOffsetMinutes(String(words).slice(match[0].length), gap);
  if (offset !== null) return Date.UTC(year, month - 1, day, hour, minute) - offset * 60000;
  return zonedInstant(year, month, day, hour, minute, zone);
}

module.exports = { WORKSPACE_ZONE, parseDue };
