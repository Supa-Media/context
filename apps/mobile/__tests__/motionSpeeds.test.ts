/**
 * THE APP MOVES AT THREE QUICK SPEEDS ON ONE CURVE, AND A HIGHLIGHT TAKES ITS TIME (UI guide, section 6).
 *
 *  1. The three speeds are the approved ones, in order: under your finger, changes or makes room, crosses the screen.
 *     For a few hours on Dec 24, 2026 they were five times as long, the mock's slow motion; Dev, the same day: "with
 *     the slow motion speed i was really just talking about the highlights. not for every animation there".
 *  2. A highlight swiping on is the one slow thing, and it has its own token, so nothing else can borrow it.
 *  3. The curve is one curve, and its numbers (for `Easing.bezier`) are the same curve as its CSS string.
 *  4. A page on a phone crosses a third of the screen at the slowest of the three; on a computer it is a small nudge
 *     at the middle speed, never a third of a wide window.
 *  5. The app holds no speed of its own: every animation in it reads a token, so another speed cannot arrive by
 *     somebody typing a number, and nothing springs or overshoots. A loop keeps its own beat, and the replays on the
 *     website keep the pace they were recorded at.
 *
 * SABOTAGE: set `layoutMs` to 1000 and 1 fails; point `HereMark` at `crossMs`, or anything else at `highlightMs`,
 * and 2 fails; change `easeBezier` and 3 fails; return `width / 3` for every width in `pageArrival` and 4 fails;
 * write `duration: 140` in `Toast.tsx`, or `Animated.spring` in `TexChatRow.tsx`, and 5 fails.
 */

import { describe, expect, test } from "@jest/globals";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { PAGE_NUDGE, pageArrival } from "../features/design/components/PageSlide";
import { layout } from "../features/design/tokens/layout";
import { motion } from "../features/design/tokens/motion";
import { appScreens } from "./appScreens";

/** Every source file under a folder. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("the three speeds", () => {
  test("are the approved ones, quickest first", () => {
    expect([motion.quickMs, motion.layoutMs, motion.crossMs]).toEqual([120, 200, 280]);
  });

  test("only a highlight is slow: the mark behind what you picked, and nothing else", () => {
    expect(motion.highlightMs).toBe(1000);
    const design = join(__dirname, "..", "features", "design");
    const slow = sources(design)
      .filter((path) => !path.endsWith(join("tokens", "motion.ts")) && readFileSync(path, "utf8").includes("motion.highlightMs"))
      .map((path) => path.slice(design.length + 1));
    expect(slow.sort()).toEqual([join("components", "HereMark.tsx"), join("components", "sketch", "SketchBox.tsx")]);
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

describe("the app", () => {
  const root = join(__dirname, "..", "features");
  /** Replays and the drawn showroom keep their own pace; the bundle is built from sources read here; the tokens are the speeds. */
  const LEFT_OUT = [join("home", "cast"), join("site", ""), join("design", "tokens", "motion.ts"), "bundle.generated.ts"];

  test("holds no speed of its own", () => {
    // An animation's length written as a number, a spring, an overshoot, or a CSS time inside a transition or animation.
    const typed = /\bduration:\s*\d|Animated\.spring|Easing\.(?:back|bounce|elastic)|(?:transition|animation)[^\n;]*?\b\d*\.?\d+m?s\b/;
    const found = [...sources(root), ...appScreens.flatMap(sources)]
      .filter((path) => !LEFT_OUT.some((part) => relative(root, path).includes(part)))
      .flatMap((path) =>
        readFileSync(path, "utf8")
          .split("\n")
          .map((line, index) => ({ line, at: `${relative(root, path)}:${index + 1}` }))
          .filter(({ line }) => !/^\s*(\*|\/\/|\/\*)/.test(line) && !/\binfinite\b/.test(line) && typed.test(line))
          .map(({ at }) => at),
      );
    expect(found).toEqual([]);
  });
});
