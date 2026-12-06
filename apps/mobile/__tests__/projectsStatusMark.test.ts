/**
 * The Projects rows' status mark (`folderPage/projects/StatusMark.tsx`), the
 * status circles review (Urkel, 2026-12-06): which words mean a project has
 * stopped, and the ring's wedge drawn to the project's percent.
 */

import { describe, expect, test } from "@jest/globals";
import { stopOf, wedge } from "../features/console/files/folderPage/projects/StatusMark";

describe("stopOf", () => {
  test("Stalled is its own stop, whatever its case", () => {
    expect(stopOf("Stalled")).toBe("stalled");
    expect(stopOf(" stalled ")).toBe("stalled");
  });

  test("the paused words are a pause, and moving or done words are not", () => {
    for (const word of ["blocked", "Waiting", "on hold", "paused"]) expect(stopOf(word)).toBe("paused");
    for (const word of ["in progress", "to do", "finished", "", "review"]) expect(stopOf(word)).toBeNull();
  });
});

describe("wedge", () => {
  const end = (d: string) => d.trim().split(/\s+/).slice(-3, -1).map(Number);

  test("starts at twelve o'clock and sweeps clockwise to the percent", () => {
    // A quarter ends at three o'clock: right of centre, level with it.
    const [x, y] = end(wedge(25));
    expect(x).toBeGreaterThan(7.5);
    expect(y).toBeCloseTo(7.5, 1);
    // Three quarters ends at nine o'clock and takes the long arc.
    const [x3, y3] = end(wedge(75));
    expect(x3).toBeLessThan(7.5);
    expect(y3).toBeCloseTo(7.5, 1);
    expect(wedge(75)).toContain(" 0 1 1 ");
    expect(wedge(25)).toContain(" 0 0 1 ");
  });

  test("90% and 10% are different shapes: the circle no longer says the same thing for both", () => {
    expect(wedge(90)).not.toBe(wedge(10));
  });

  test("a percent past the ends stays a drawable wedge", () => {
    expect(wedge(150)).not.toContain("NaN");
    expect(wedge(-5)).not.toContain("NaN");
  });
});
