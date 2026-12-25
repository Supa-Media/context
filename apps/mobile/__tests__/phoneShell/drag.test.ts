import { describe, expect, test } from "@jest/globals";
import { claimOf, follow, goesBack, rangeOf, settle } from "../../features/console/phoneShell/drag";

const LEFT = 328;
const RIGHT = 343;

describe("the phone shell's swipes", () => {
  test("a drag is a swipe only once it is clearly sideways", () => {
    expect(claimOf(6, 1)).toBe("wait");
    expect(claimOf(14, 4)).toBe("swipe");
    expect(claimOf(-14, 4)).toBe("swipe");
    expect(claimOf(5, 20)).toBe("scroll");
    // Slanted: more across than down, but not by enough to take a scroll away.
    expect(claimOf(14, 12)).toBe("scroll");
  });

  test("the page follows the finger, and never past its drawer", () => {
    const right = rangeOf(0, 20, LEFT, RIGHT);
    expect(follow(0, 126, right)).toBe(126);
    expect(follow(0, 900, right)).toBe(LEFT);
    expect(follow(0, -50, right)).toBe(0);
  });

  test("closing the files never swings through to the tools", () => {
    const range = rangeOf(LEFT, -20, LEFT, RIGHT);
    expect(follow(LEFT, -900, range)).toBe(0);
  });

  test("a side with nothing in it does not move", () => {
    expect(follow(0, -200, rangeOf(0, -20, LEFT, 0))).toBeCloseTo(0);
    expect(follow(0, 200, rangeOf(0, 20, 0, RIGHT))).toBeCloseTo(0);
  });

  test("a slow drag settles by how far it went, a flick by its direction", () => {
    expect(settle(100, 0, LEFT, RIGHT)).toBe(0);
    expect(settle(200, 0, LEFT, RIGHT)).toBe(LEFT);
    expect(settle(40, 0.6, LEFT, RIGHT)).toBe(LEFT);
    expect(settle(300, -0.6, LEFT, RIGHT)).toBe(0);
    expect(settle(-40, -0.6, LEFT, RIGHT)).toBe(-RIGHT);
    expect(settle(-300, 0.6, LEFT, RIGHT)).toBe(0);
  });
});

describe("going back with a swipe", () => {
  const WIDTH = 390;
  test("a slow drag goes back past two fifths of the screen, and not before", () => {
    expect(goesBack(170, 0, WIDTH)).toBe(true);
    expect(goesBack(140, 0, WIDTH)).toBe(false);
  });
  test("a flick goes back from anywhere, and a flick the other way stays", () => {
    expect(goesBack(30, 0.6, WIDTH)).toBe(true);
    expect(goesBack(300, -0.6, WIDTH)).toBe(false);
  });
  test("a page that has not moved stays", () => {
    expect(goesBack(0, 0.6, WIDTH)).toBe(false);
  });
});
