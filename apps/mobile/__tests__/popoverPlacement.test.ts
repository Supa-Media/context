/**
 * Where a menu goes relative to the button that opened it.
 *
 * `placeFrom` is the shared rule every presentation of the menu uses (UI guide
 * 3-components, row "Menu": a menu opens from the button you pressed). A bare
 * point still works — right-click and long-press keep the pointer — and a
 * button's rect places the box below it, flipping above at the bottom edge and
 * right-aligning at the right edge.
 */

import { describe, expect, test } from "@jest/globals";
import { GAP, MARGIN, placeFrom } from "../features/design/components/popoverPlacement";
import { anchorFromEvent } from "../features/design/components/menuAnchor";

const view = { width: 1200, height: 800 };

describe("placeFrom: a button's rect", () => {
  test("opens below the button, starting at its left edge", () => {
    const box = placeFrom({ x: 100, y: 100, width: 80, height: 32 }, { width: 200, height: 150 }, view);
    expect(box.left).toBe(100);
    expect(box.top).toBe(100 + 32 + GAP);
    expect(box.width).toBe(200);
    expect(box.height).toBe(150);
  });

  test("flips above the button at the bottom edge instead of clipping", () => {
    const box = placeFrom({ x: 300, y: 750, width: 80, height: 32 }, { width: 200, height: 200 }, view);
    // Below would run past 800 - MARGIN, so the box ends GAP above the button.
    expect(box.top).toBe(750 - GAP - 200);
    expect(box.top + box.height).toBe(750 - GAP);
    expect(box.top).toBeGreaterThanOrEqual(MARGIN);
  });

  test("right-aligns to the button's right edge at the right edge of the window", () => {
    const box = placeFrom({ x: 1100, y: 100, width: 80, height: 32 }, { width: 200, height: 150 }, view);
    expect(box.left).toBe(1100 + 80 - 200);
    expect(box.left + box.width).toBe(1180);
    expect(box.left + box.width).toBeLessThanOrEqual(view.width - MARGIN);
  });

  test("flips above and right-aligns together in the bottom-right corner", () => {
    const box = placeFrom({ x: 1120, y: 770, width: 60, height: 24 }, { width: 220, height: 180 }, view);
    expect(box.left + box.width).toBeLessThanOrEqual(view.width - MARGIN);
    expect(box.top + box.height).toBeLessThanOrEqual(770 - GAP);
    expect(box.top).toBeGreaterThanOrEqual(MARGIN);
  });

  test("a button taller than the room on either side is clamped to the window, not run off it", () => {
    const short = { width: 800, height: 400 };
    const box = placeFrom({ x: 100, y: 200, width: 80, height: 40 }, { width: 200, height: 700 }, short);
    expect(box.top).toBeGreaterThanOrEqual(MARGIN);
    expect(box.top + box.height).toBeLessThanOrEqual(short.height - MARGIN);
  });
});

describe("placeFrom: a bare point (right-click, long-press)", () => {
  test("falls back to the pointer rule: down and right of the point", () => {
    const box = placeFrom({ x: 300, y: 200 }, { width: 200, height: 150 }, view);
    expect(box.left).toBe(300);
    expect(box.top).toBe(200);
  });

  test("flips at the edges exactly as a point always has", () => {
    const box = placeFrom({ x: 1180, y: 790 }, { width: 200, height: 150 }, view);
    expect(box.left + box.width).toBeLessThanOrEqual(view.width - MARGIN);
    expect(box.top + box.height).toBeLessThanOrEqual(view.height - MARGIN);
  });
});

describe("anchorFromEvent", () => {
  test("reads the element's rect when the event came from one", () => {
    const currentTarget = {
      getBoundingClientRect: () => ({ left: 12, top: 34, width: 56, height: 78 }),
    };
    expect(anchorFromEvent({ currentTarget })).toEqual({ x: 12, y: 34, width: 56, height: 78 });
  });

  test("keeps the pointer point when there is no element to measure", () => {
    expect(anchorFromEvent({ pageX: 40, pageY: 50 })).toEqual({ x: 40, y: 50 });
  });

  test("is undefined when neither is present", () => {
    expect(anchorFromEvent({})).toBeUndefined();
  });
});
