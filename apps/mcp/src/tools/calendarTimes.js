/**
 * The end of an event a call leaves out, worked out the one way it can be without guessing
 * (`docs/decisions/communications/calendar-writes.md`, "An end left out"). Kept equal to
 * `apps/convex/functions/lib/calendarTimes.ts`, which works it out again.
 *
 * - A create with no end: a timed start runs `DEFAULT_MINUTES` (Google Calendar's own default length), a whole day
 *   ends the next day, as Google takes a one-day event. 2026-11-27: Tex sent a create with a start and no end, which
 *   the schema allowed and the check refused, and the person waited for a second call.
 * - `duration_minutes` is the other way to say the end of a timed start.
 * - An end written without an offset (`2026-11-27T12:30:00`) takes the start's: the clock the start was read on.
 * - A move or edit with a new start and no new end keeps the event's own length, worked out by the control plane from
 *   the event it found (`keptEnd`).
 *
 * Every end is written in the start's own offset, so the person reads the same clock for both.
 */

export const DEFAULT_MINUTES = 60;
export const MAX_MINUTES = 14 * 24 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/;
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;

/** A date-time's offset ("-05:00", "Z"), or null for anything else. */
function offsetOf(value) {
  if (typeof value !== "string" || !DATE_TIME.test(value)) return null;
  return value.endsWith("Z") ? "Z" : value.slice(-6);
}

/** An end written without an offset, given the start's; anything else as it came. */
export function withStartOffset(start, end) {
  const offset = offsetOf(start);
  return offset !== null && typeof end === "string" && LOCAL.test(end) ? `${end}${offset}` : end;
}

/** A timed start plus `minutes`, written in the start's own offset; null for a whole day or anything else. */
export function addMinutes(start, minutes) {
  const offset = offsetOf(start);
  if (offset === null || !Number.isFinite(minutes)) return null;
  const wall = Date.parse(`${start.slice(0, start.length - offset.length)}Z`);
  if (!Number.isFinite(wall)) return null;
  return `${new Date(wall + minutes * 60_000).toISOString().slice(0, 19)}${offset}`;
}

/** A whole day plus `days`. */
function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Whether `value` is a whole number of minutes an event may last. */
export function validMinutes(value) {
  return Number.isInteger(value) && value >= 1 && value <= MAX_MINUTES;
}

/**
 * The end a create or a new time takes: `{ end, filled }` (`filled` true when it was worked out, not given), or
 * `{ error }`. `end` is undefined when none was given and none is defaulted (a move's, kept from the event).
 */
export function resolveEnd(start, end, minutes, { defaulted, fields: [from, to] = ["start", "end"] }) {
  if (minutes !== undefined) {
    if (end !== undefined) return { error: `pass ${to} or duration_minutes, not both. Drop one.` };
    if (!validMinutes(minutes)) return { error: `duration_minutes is a whole number of minutes from 1 to ${MAX_MINUTES.toLocaleString("en-US")}.` };
    const at = addMinutes(start, minutes);
    if (at === null) return { error: `duration_minutes is for a ${from} with a time; a whole day ends the next day, so leave both out.` };
    return { end: at, filled: true };
  }
  if (end !== undefined) return { end: withStartOffset(start, end), filled: false };
  if (!defaulted) return { end: undefined, filled: false };
  if (typeof start === "string" && DATE.test(start)) return { end: addDays(start, 1), filled: true };
  const at = addMinutes(start, DEFAULT_MINUTES);
  return at === null ? { end: undefined, filled: false } : { end: at, filled: true };
}

/**
 * The end a moved event takes when the call gave none: its own length now, from `newStart`, in `newStart`'s offset;
 * null when the two are not the same kind (a whole-day event moved to a time, or the other way), which needs an end.
 */
export function keptEnd(oldStart, oldEnd, newStart) {
  if (typeof oldStart !== "string" || typeof oldEnd !== "string" || typeof newStart !== "string") return null;
  if (DATE.test(oldStart) && DATE.test(oldEnd) && DATE.test(newStart)) {
    const days = Math.round((Date.parse(`${oldEnd}T00:00:00Z`) - Date.parse(`${oldStart}T00:00:00Z`)) / DAY_MS);
    return days >= 1 ? addDays(newStart, days) : null;
  }
  const length = Date.parse(oldEnd) - Date.parse(oldStart);
  if (!DATE_TIME.test(oldStart) || !DATE_TIME.test(oldEnd) || !Number.isFinite(length) || length <= 0) return null;
  return addMinutes(newStart, Math.round(length / 60_000));
}
