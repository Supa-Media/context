/**
 * THE APP MOVES AT THREE SPEEDS ON ONE CURVE (UI guide, section 6; Dev, 2026-12-24).
 *
 *  1. The three speeds are the approved ones, in order: under your finger, changes or makes room, crosses the screen.
 *  2. The curve is one curve, and its numbers (for `Easing.bezier`) are the same curve as its CSS string.
 *  3. A page on a phone crosses a third of the screen at the slowest speed; on a computer it is a small nudge at the
 *     middle speed, never a third of a wide window.
 *  4. The design system holds no speed of its own: every animation in it reads a token, so a fourth speed cannot
 *     arrive by somebody typing a number.
 *
 * SABOTAGE: set `layoutMs` back to 200 and 1 fails; change `easeBezier` and 2 fails; return `width / 3` for every
 * width in `pageArrival` and 3 fails; write `duration: 140` in `Toast.tsx` and 4 fails.
 */

import { describe, expect, test } from "@jest/globals";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PAGE_NUDGE, pageArrival } from "../features/design/components/PageSlide";
import { layout } from "../features/design/tokens/layout";
import { motion } from "../features/design/tokens/motion";

describe("the three speeds", () => {
  test("are the approved ones, quickest first", () => {
    expect([motion.quickMs, motion.layoutMs, motion.crossMs]).toEqual([600, 1000, 1400]);
  });

  test("share one curve, the same as numbers and as CSS", () => {
    expect(motion.ease).toBe(`cubic-bezier(${motion.easeBezier.join(", ")})`);
    // Starts fast and settles soft, and never leaves the 0 to 1 box: nothing overshoots.
    const [, y1, , y2] = motion.easeBezier;
    expect(y1).toBeGreaterThanOrEqual(0);
    expect(y2).toBeLessThanOrEqual(1);
  });
});

describe("a page arriving", () => {
  test("crosses a third of a phone at the slowest speed", () => {
    expect(pageArrival(390)).toEqual({ travel: 130, ms: motion.crossMs });
  });

  test("is a small nudge at the middle speed on a computer", () => {
    expect(pageArrival(1440)).toEqual({ travel: PAGE_NUDGE, ms: motion.layoutMs });
    expect(pageArrival(layout.narrowBreakpoint)).toEqual({ travel: PAGE_NUDGE, ms: motion.layoutMs });
    expect(pageArrival(layout.narrowBreakpoint - 1).ms).toBe(motion.crossMs);
  });
});

describe("the design system", () => {
  const root = join(__dirname, "..", "features", "design");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === "__tests__" ? [] : files(path);
      return /\.tsx?$/.test(name) ? [path] : [];
    });

  test("holds no speed of its own", () => {
    // An animation's length written as a number, or a CSS time inside a transition or animation.
    const typed = /\bduration:\s*\d|(?:transition|animation)[^\n;]*?\b\d+(?:\.\d+)?m?s\b/;
    const found = files(root)
      .filter((path) => !path.endsWith(join("tokens", "motion.ts")))
      .flatMap((path) =>
        readFileSync(path, "utf8")
          .split("\n")
          .map((line, index) => ({ line, at: `${path.slice(root.length + 1)}:${index + 1}` }))
          .filter(({ line }) => !/^\s*(\*|\/\/|\/\*)/.test(line) && typed.test(line))
          .map(({ at }) => at),
      );
    expect(found).toEqual([]);
  });
});
