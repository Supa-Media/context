/**
 * THE AREA ROW'S STATUS WORDS FOLLOW ITS VERDICT (the owner's approved mock, 2026-12-10).
 *
 * A good verdict reads "On track" (green), a goal still being climbed and behind its line reads "Under target"
 * (amber), a broken limit reads "Needs a look" (red), and an area with no verdict has no status at all. The
 * properties with teeth: exceeds, on target and on pace all read as on track; under is the only waiting; over
 * is the only blocked; null stays null.
 */

import { describe, expect, test } from "@jest/globals";
import { areaStatus } from "../features/console/files/folderPage/areas/areaStatus";
import { verdictOf, type Verdict, type VerdictKind } from "../features/console/files/folderPage/areas/verdict";

const verdictFor = (kind: VerdictKind): Verdict => ({
  kind,
  words: kind === "exceeds" ? "Exceeds target" : kind === "on" ? "On target" : kind === "pace" ? "On pace" : kind === "under" ? "Under target" : "Needs a look",
  good: kind === "exceeds" || kind === "on" || kind === "pace",
  pace: "",
});

describe("areaStatus", () => {
  test("no verdict, no status: an area with no metric or no reading has no words", () => {
    expect(areaStatus(null, null)).toBeNull();
    expect(areaStatus(null, "Ada")).toBeNull();
  });

  test("a good verdict is On track, in its own tone, whichever good kind it is", () => {
    for (const kind of ["exceeds", "on", "pace"] as const) {
      expect(areaStatus(verdictFor(kind), null)).toEqual({ tone: "track", words: "On track" });
    }
  });

  test("a goal still being climbed and behind its line is Under target, the amber waiting tone", () => {
    expect(areaStatus(verdictFor("under"), "Lin")).toEqual({ tone: "waiting", words: "Under target" });
  });

  test("a broken limit is Needs a look, the red blocked tone", () => {
    expect(areaStatus(verdictFor("over"), "Lin")).toEqual({ tone: "blocked", words: "Needs a look" });
  });

  test("the owner's name does not change the words", () => {
    expect(areaStatus(verdictFor("under"), null)).toEqual(areaStatus(verdictFor("under"), "Ada"));
  });

  test("a real verdict from a value and a target maps the same way", () => {
    const now = Date.UTC(2026, 11, 10);
    expect(areaStatus(verdictOf("$420", "under $600", null, now), null)).toEqual({ tone: "track", words: "On track" });
    expect(areaStatus(verdictOf("$640", "under $600", null, now), null)).toEqual({ tone: "blocked", words: "Needs a look" });
    expect(areaStatus(verdictOf("36", "at least 40", null, now), null)).toEqual({ tone: "waiting", words: "Under target" });
    expect(areaStatus(verdictOf(null, "at least 40", null, now), null)).toBeNull();
  });
});
