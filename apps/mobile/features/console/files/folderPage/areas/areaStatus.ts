/**
 * The status words an area's row draws beside its name (the owner's approved mock, 2026-12-10): plain words
 * with a pencil mark (`StatusWords`), never a pill or a coloured number. The verdict (`verdict.ts`) says the
 * tone: a good verdict is "On track" (green), a goal still being climbed and below its line is "Under
 * target" (amber), and a broken limit is "Needs a look" (red). No verdict, no status: null.
 *
 * `ownerLabel` is the owner's name as the row shows it after the area's name; the words here do not name
 * anyone, so it is accepted for the caller's copy and unused.
 */

import type { Verdict } from "../../data/verdict";

export interface AreaStatus {
  readonly tone: "track" | "waiting" | "blocked";
  readonly words: string;
}

export function areaStatus(verdict: Verdict | null, ownerLabel: string | null): AreaStatus | null {
  void ownerLabel;
  if (verdict === null) return null;
  if (verdict.good) return { tone: "track", words: "On track" };
  if (verdict.kind === "under") return { tone: "waiting", words: "Under target" };
  return { tone: "blocked", words: "Needs a look" };
}
