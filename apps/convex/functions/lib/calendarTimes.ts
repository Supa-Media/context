/**
 * The end of an event a change leaves out, worked out the one way it can be without guessing. Kept equal to
 * `apps/mcp/src/tools/calendarTimes.js`, which works it out first (`docs/decisions/communications/calendar-writes.md`,
 * "An end left out"): a timed start runs `DEFAULT_MINUTES` (Google Calendar's own default), a whole day ends the next
 * day, `duration_minutes` says the end another way, an end without an offset takes the start's, and a move with a new
 * start alone keeps the event's own length (`keptEnd`). Every end is written in the start's own offset.
 */

export const DEFAULT_MINUTES = 60;
export const MAX_MINUTES = 14 * 24 * 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})$/;
const LOCAL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/;

function offsetOf(value: unknown): string | null {
  if (typeof value !== "string" || !DATE_TIME.test(value)) return null;
  return value.endsWith("Z") ? "Z" : value.slice(-6);
}

/** An end written without an offset, given the start's; anything else as it came. */
export function withStartOffset(start: unknown, end: unknown): unknown {
  const offset = offsetOf(start);
  return offset !== null && typeof end === "string" && LOCAL.test(end) ? `${end}${offset}` : end;
}

/** A timed start plus `minutes`, written in the start's own offset; null for a whole day or anything else. */
export function addMinutes(start: unknown, minutes: number): string | null {
  const offset = offsetOf(start);
  if (offset === null || typeof start !== "string" || !Number.isFinite(minutes)) return null;
  const wall = Date.parse(`${start.slice(0, start.length - offset.length)}Z`);
  if (!Number.isFinite(wall)) return null;
  return `${new Date(wall + minutes * 60_000).toISOString().slice(0, 19)}${offset}`;
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function validMinutes(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1 && (value as number) <= MAX_MINUTES;
}

/**
 * The end a create or a new time takes, or null when the call says it in a way that is refused (an end and
 * duration_minutes both, a duration out of range or for a whole day). `undefined` when none was given and none is
 * defaulted (a move's, kept from the event).
 */
export function resolveEnd(start: unknown, end: unknown, minutes: unknown, defaulted: boolean): unknown | null {
  if (minutes !== undefined) {
    if (end !== undefined || !validMinutes(minutes)) return null;
    return addMinutes(start, minutes);
  }
  if (end !== undefined) return withStartOffset(start, end);
  if (!defaulted) return undefined;
  if (typeof start === "string" && DATE.test(start)) return addDays(start, 1);
  return addMinutes(start, DEFAULT_MINUTES) ?? undefined;
}

/**
 * A moved event's end when the change named none: its own length now, from `newStart`, in `newStart`'s offset; null
 * when the two are not the same kind (a whole-day event moved to a time, or the other way).
 */
export function keptEnd(oldStart: unknown, oldEnd: unknown, newStart: unknown): string | null {
  if (typeof oldStart !== "string" || typeof oldEnd !== "string" || typeof newStart !== "string") return null;
  if (DATE.test(oldStart) && DATE.test(oldEnd) && DATE.test(newStart)) {
    const days = Math.round((Date.parse(`${oldEnd}T00:00:00Z`) - Date.parse(`${oldStart}T00:00:00Z`)) / DAY_MS);
    return days >= 1 ? addDays(newStart, days) : null;
  }
  const length = Date.parse(oldEnd) - Date.parse(oldStart);
  if (!DATE_TIME.test(oldStart) || !DATE_TIME.test(oldEnd) || !Number.isFinite(length) || length <= 0) return null;
  return addMinutes(newStart, Math.round(length / 60_000));
}
