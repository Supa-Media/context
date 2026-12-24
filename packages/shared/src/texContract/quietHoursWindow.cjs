/**
 * A `quiet-hours:` value read as a window (Tex's code says what quiet hours hold), with
 * no imports: Tex's check-ins and its settings by text, and the Tex page's settings (`settingHabits.cjs`), read the
 * same words.
 */

/** One time of day, `11 pm`, `7am`, `22:00`, `7:30 am`, as minutes after midnight, or null. */
function minutesOf(words) {
  const match = /^\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*$/i.exec(words);
  if (match === null) return null;
  let hour = Number(match[1]);
  const minute = match[2] === undefined ? 0 : Number(match[2]);
  if (minute > 59) return null;
  const half = match[3]?.toLowerCase().replace(/\./g, "");
  if (half !== undefined) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half === "pm" ? 12 : 0);
  } else if (match[2] === undefined || hour > 23) {
    // A bare number is too unsure to keep anyone from being texted.
    return null;
  }
  return hour * 60 + minute;
}

/** The window a `quiet-hours:` value names, `{ from, until }` in minutes after midnight, or null when it names none. */
function readQuietHours(value) {
  if (typeof value !== "string") return null;
  const parts = value.replace(/^["']|["']$/g, "").split(/\s*(?:\bto\b|–|—|-|until)\s*/i);
  if (parts.length !== 2) return null;
  const from = minutesOf(parts[0]);
  const until = minutesOf(parts[1]);
  if (from === null || until === null || from === until) return null;
  return { from, until };
}

module.exports = { minutesOf, readQuietHours };
