/**
 * The phone's floating bar steps away while somebody reads on down a note and
 * comes back when they scroll up (phone audit 2026-12-08, N-P1).
 */
import { describe as group, expect, test } from "@jest/globals";
import { AWAY_AFTER, AWAY_STEP, barAwayAfter } from "../features/app/appFrame/scrollAway";

group("the bottom bar while reading (N-P1)", () => {
  test("reading on down, past the first screen, puts it away", () => {
    expect(barAwayAfter(false, 300, 300 + AWAY_STEP)).toBe(true);
  });

  test("scrolling back up even a little brings it back", () => {
    expect(barAwayAfter(true, 900, 900 - AWAY_STEP)).toBe(false);
  });

  test("near the top it always shows", () => {
    expect(barAwayAfter(true, AWAY_AFTER + 40, AWAY_AFTER)).toBe(false);
    expect(barAwayAfter(false, 0, AWAY_AFTER)).toBe(false);
  });

  test("a resting thumb's small moves change nothing", () => {
    expect(barAwayAfter(true, 500, 500 - (AWAY_STEP - 1))).toBe(true);
    expect(barAwayAfter(false, 500, 500 + (AWAY_STEP - 1))).toBe(false);
  });

  test("a number that is not one leaves it as it was", () => {
    expect(barAwayAfter(true, 500, Number.NaN)).toBe(true);
  });
});
