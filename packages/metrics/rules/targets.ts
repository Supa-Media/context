/**
 * Numbers as people write them, and whether one meets its target: `$1,200`, `2.4 days`, `under 800 ms`, `10 or more`.
 * Pure.
 */

/** A value as written, `$512` or `2.4 days`. */
interface Written {
  readonly value: string;
}

/** The leading number of a value as written: `$1,200` → 1200, `2.4 days` → 2.4, `7/10` → 7. */
export function leadingNumber(value: string): number | null {
  const match = /-?\d[\d,]*(?:\.\d+)?|-?\.\d+/.exec(value.replace(/^[^\d.-]+/, ""));
  if (match === null) return null;
  const n = Number(match[0].replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** Milliseconds in one of a time unit, by the words a value is written with. */
const TIME_UNITS: ReadonlyArray<[RegExp, number]> = [
  [/^(ms|msec|millisecond)s?\b/, 1],
  [/^(s|sec|secs|second|seconds)\b/, 1_000],
  [/^(m|min|mins|minute|minutes)\b/, 60_000],
  [/^(h|hr|hrs|hour|hours)\b/, 3_600_000],
  [/^(d|day|days)\b/, 86_400_000],
  [/^(w|wk|wks|week|weeks)\b/, 604_800_000],
];

/** A value's number in milliseconds when it is written with a time unit (`1436 ms`, `2 s`, `2.4 days`), else null. */
export function timeOf(value: string): number | null {
  const n = leadingNumber(value);
  if (n === null) return null;
  const rest = value.replace(/^[^\d.-]*-?\d[\d,]*(?:\.\d+)?|^[^\d.-]*-?\.\d+/, "").trim().toLowerCase();
  for (const [unit, ms] of TIME_UNITS) if (unit.test(rest)) return n * ms;
  return null;
}

/**
 * A target that puts its direction after the number, as people write it,
 * turned to the word-first form the rest of this file reads: `10 or more` →
 * `at least 10`, `4 or less` → `at most 4`. Anything else is returned as written.
 */
export function directedTarget(target: string): string {
  const after = /^\s*(.*?\S)\s+or\s+(more|higher|above|greater|over|less|fewer|lower|below|under)\s*$/i.exec(target);
  if (after === null || !/\d/.test(after[1]!)) return target;
  const up = /^(more|higher|above|greater|over)$/i.test(after[2]!);
  return `${up ? "at least" : "at most"} ${after[1]}`;
}

/**
 * Whether a reading meets its target, where the target says which way is
 * good: `under $600`, `below 2 days`, `over 100`, `at least 7`, `10 or more`. Times compare
 * across units, so `1436 ms` misses `under 800 ms` and meets `under 2 s`.
 * Null when the target says neither or either side has no number.
 */
export function meetsTarget(reading: Written, target: string | null): boolean | null {
  if (target === null) return null;
  const want = /^\s*(under|below|less than|at most|<=?|over|above|more than|at least|>=?)\s*(.*)$/i.exec(directedTarget(target));
  if (want === null) return null;
  const limitTime = timeOf(want[2]!);
  const haveTime = timeOf(reading.value);
  const both = limitTime !== null && haveTime !== null;
  const limit = both ? limitTime : leadingNumber(want[2]!);
  const have = both ? haveTime : leadingNumber(reading.value);
  if (limit === null || have === null) return null;
  const word = want[1]!.toLowerCase();
  if (word === "under" || word === "below" || word === "less than" || word === "<") return have < limit;
  if (word === "at most" || word === "<=") return have <= limit;
  if (word === "at least" || word === ">=") return have >= limit;
  return have > limit;
}

/** How a seat's first metric stands: on target, off it, or nothing to say (no reading, no target, or one that says no direction). */
export type TargetState = "met" | "missed" | "unknown";

export function targetState(reading: Written | undefined, target: string | null): TargetState {
  if (reading === undefined) return "unknown";
  const met = meetsTarget(reading, target);
  return met === null ? "unknown" : met ? "met" : "missed";
}

/**
 * A target's limit as a number on the readings' own scale, for the dashed
 * line a trend draws: `under 800 ms` is 800 against readings in ms, and
 * `under 2 s` is 2000 against them too. Null when the target names no number.
 */
export function targetNumber(reading: Written, target: string | null): number | null {
  if (target === null) return null;
  const want = /^\s*(?:under|below|less than|at most|<=?|over|above|more than|at least|>=?)?\s*(.*)$/i.exec(directedTarget(target));
  const limitText = want?.[1] ?? target;
  const limit = leadingNumber(limitText);
  if (limit === null) return null;
  const limitTime = timeOf(limitText);
  const haveTime = timeOf(reading.value);
  const have = leadingNumber(reading.value);
  if (limitTime === null || haveTime === null || have === null || have === 0) return limit;
  return limitTime / (haveTime / have);
}

export type TargetMode = "over" | "under";

/** The words that say a target is a limit, and those that say it is a goal. */
const UNDER = /^\s*(under|below|less than|at most|<=?|≤)\s*/i;

const OVER = /^\s*(over|above|more than|at least|>=?|≥)\s*/i;

/** A target as written, `under 30 min`, as the picker's two halves; a target in no direction reads as Over. */
export function splitTarget(target: string | null): { mode: TargetMode; value: string } {
  const said = directedTarget(target?.trim() ?? "");
  if (UNDER.test(said)) return { mode: "under", value: said.replace(UNDER, "").trim() };
  return { mode: "over", value: said.replace(OVER, "").trim() };
}

/** What Save writes after `target`: `over $5`, or null with no value. */
export function targetWords(mode: TargetMode, value: string): string | null {
  const v = value.trim().replace(OVER, "").replace(UNDER, "").trim();
  return v === "" ? null : `${mode} ${v}`;
}
