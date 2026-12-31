/**
 * What a routine's editor holds: how often it repeats, on which days and at which times. Pure: no React, no storage.
 * Repeats is the folder the note sits in, On is its `on:` line, At is `at:` and the switch is `paused:`; the host turns
 * a draft into those lines.
 */
import { MAX_ROUTINE_TIMES } from "@context/shared/src/areaRoutines.cjs";
import { parseTime } from "@context/shared/src/routines.cjs";

export { MAX_ROUTINE_TIMES };

export type Repeats = "Daily" | "Weekly" | "Monthly" | "Hourly";
export const REPEATS: readonly Repeats[] = ["Daily", "Weekly", "Monthly", "Hourly"];

export interface Draft {
  readonly name: string;
  readonly repeats: Repeats;
  /** The folder it is in now, kept while Repeats still says the same (`every-2-weeks` stays). */
  readonly folder: string;
  /** 0 = Monday. */
  readonly days: readonly number[];
  /** "9 am", "1:30 pm". */
  readonly times: readonly string[];
  readonly everyHours: number;
  readonly paused: boolean;
  /** `on:` for a monthly one (`1st`, `last`), kept as written. */
  readonly monthDay: string | null;
}

export const ALL_DAYS: readonly number[] = [0, 1, 2, 3, 4, 5, 6];

/** `{hour: 13, minute: 30}` → "1:30 pm". */
export function timeWords(at: { hour: number; minute: number }): string {
  const hour = at.hour % 12 === 0 ? 12 : at.hour % 12;
  return `${hour}${at.minute === 0 ? "" : `:${String(at.minute).padStart(2, "0")}`} ${at.hour < 12 ? "am" : "pm"}`;
}

/** A time typed in the editor, "2pm" or "14:00", as the chip says it; null when it isn't one. */
export function readTime(typed: string): string | null {
  const at = parseTime(typed);
  return at === null ? null : timeWords(at);
}

/** A new routine's draft: every day at 9 am. */
export function blankDraft(): Draft {
  return { name: "", repeats: "Daily", folder: "daily", days: ALL_DAYS, times: ["9 am"], everyHours: 3, paused: false, monthDay: null };
}

/** Repeats changed: On and At follow what the new one can say. */
export function withRepeats(draft: Draft, repeats: Repeats): Draft {
  if (repeats === draft.repeats) return draft;
  const times = repeats === "Hourly" ? [] : draft.times.length === 0 ? ["9 am"] : draft.times;
  const days = repeats === "Weekly" && draft.days.length === 7 ? [0] : draft.repeats === "Monthly" || repeats === "Hourly" ? ALL_DAYS : draft.days;
  return { ...draft, repeats, times, days, monthDay: null };
}

/** A day turned on or off. The last one on stays: a routine with no day never runs. */
export function withDay(draft: Draft, day: number): Draft {
  if (!draft.days.includes(day)) return { ...draft, days: [...draft.days, day].sort((a, b) => a - b) };
  return draft.days.length === 1 ? draft : { ...draft, days: draft.days.filter((each) => each !== day) };
}

/** One more time, in the day's order. */
export function withTime(draft: Draft, time: string): Draft {
  const minutes = (each: string) => {
    const at = parseTime(each);
    return at === null ? 0 : at.hour * 60 + at.minute;
  };
  return draft.times.includes(time) ? draft : { ...draft, times: [...draft.times, time].sort((a, b) => minutes(a) - minutes(b)) };
}
