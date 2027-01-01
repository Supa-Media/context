/** How an area is doing, from its number and from what people said. */
import type { Answer, CheckIn } from "./checkIns.js";

/** One reading of the main metric, judged against the goal it has. `good` is null where nothing can be judged. */
export interface JudgedReading {
  readonly good: boolean | null;
  /** "Dec 15"; "" when nothing says when. */
  readonly when: string;
}

export interface AreaCheckIn {
  readonly checkIn: CheckIn;
  /** `answersOf`, every area it is about. */
  readonly answers: readonly Answer[];
}

export interface AreaStanding {
  /** `quiet`: nobody has said and no number tells. */
  readonly state: "slipping" | "fine" | "quiet";
  /** When it began to slip, "Dec 15"; "" when nothing says, or when it isn't slipping. */
  readonly since: string;
  /** The same moment in ms where a person said so; null where the number did, or it isn't slipping. */
  readonly sinceAt: number | null;
  /** The newest words anybody said about it, whatever it is doing; null when nobody has. */
  readonly said: Answer | null;
  /** The newest answer that said how it is going, with or without words. */
  readonly heard: Answer | null;
  /** For `quiet`: `No check-in` when people were asked and nobody answered, else `Nothing to go by yet`. Else "". */
  readonly quiet: string;
}

/** `readings` oldest first. */
export declare function standingOf(area: string, readings: readonly JudgedReading[], checkIns: readonly AreaCheckIn[], now: number): AreaStanding;
/** Three lists, each in name order. */
export declare function byStanding<T extends { readonly name: string; readonly standing: AreaStanding }>(areas: readonly T[]): { readonly slipping: T[]; readonly quiet: T[]; readonly fine: T[] };
/** The title and the line under it: "3 areas are slipping" and "The other 6 are doing fine." */
export declare function homeWords(counts: { readonly slipping: number; readonly quiet: number; readonly fine: number }): { readonly title: string; readonly under: string };
