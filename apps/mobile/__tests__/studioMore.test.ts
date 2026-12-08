import { describe, expect, test } from "@jest/globals";
import { HEADER_MIN_WINDOW, studioMoreChoice, studioMoreItems } from "../features/studio/studioMore";

/* The cast studio's header on a phone (defect A-B3, 2026-12-07): frame, pace and Sounds go into one menu. */

describe("the narrow studio header's menu", () => {
  test("offers the frame and the pace as pages naming what is chosen, and Sounds checked while open", () => {
    const items = studioMoreItems("desktop", "lively", false);
    expect(items.map((item) => [item.label, item.value ?? null])).toEqual([
      ["Frame", "Desktop"],
      ["Pace", "Lively"],
      ["Sounds", null],
    ]);
    expect(items[0]!.items!.map((item) => [item.label, item.checked])).toEqual([
      ["Phone", false],
      ["Desktop", true],
      ["Square", false],
    ]);
    expect(items[1]!.items!.map((item) => [item.label, item.checked])).toEqual([
      ["Slow", false],
      ["Lively", true],
      ["Fast", false],
    ]);
    expect(items[2]!.checked).toBe(false);
    expect(studioMoreItems("phone", "fast", true)[2]!.checked).toBe(true);
  });

  test("turns each row into what it does, and a page's own row into nothing", () => {
    expect(studioMoreChoice("frame:square")).toEqual({
      kind: "frame",
      frame: "square",
    });
    expect(studioMoreChoice("pace:slow")).toEqual({
      kind: "pace",
      pace: "slow",
    });
    expect(studioMoreChoice("sounds")).toEqual({ kind: "sounds" });
    expect(studioMoreChoice("frame")).toBeNull();
    expect(studioMoreChoice("pace")).toBeNull();
    // An id that names no frame or pace is never passed on.
    expect(studioMoreChoice("frame:wide" as never)).toBeNull();
    expect(studioMoreChoice("pace:warp" as never)).toBeNull();
  });

  test("folds the header on every phone and keeps it whole on a laptop", () => {
    expect(HEADER_MIN_WINDOW).toBeGreaterThan(430);
    expect(HEADER_MIN_WINDOW).toBeLessThanOrEqual(1280);
  });
});
