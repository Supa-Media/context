/**
 * @jest-environment jsdom
 */

/**
 * The letter is drawn first and the rows are ranked after it, so Enter can be
 * pressed while the rows are still the last letter's. It opens the first row
 * for the words in the field, never the row that happened to still be drawn.
 *
 * `fixtures.ts`'s `type` waits for everything to settle, which is the moment
 * this is about, so the two events are sent here as a browser sends them: the
 * letter's own drawing finished, the ranking not started.
 */

import { describe, expect, test } from "@jest/globals";
import { act } from "react";
import { flushSync } from "react-dom";
import { DESKTOP, mount } from "./fixtures";

const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;

describe("Enter before the rows have caught up", () => {
  test("waits for them, and opens the match for what was typed", () => {
    const palette = mount(DESKTOP);
    const input = palette.find("palette-input") as HTMLInputElement;
    const drawnFirst = { field: "", row: "" };
    act(() => {
      flushSync(() => {
        setter.call(input, "nora");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      drawnFirst.field = input.value;
      drawnFirst.row = palette.rowLabels()[0];
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      expect(palette.chosen).toEqual([]);
    });
    // The letters were on screen while the rows were still the untyped ones.
    expect(drawnFirst.field).toBe("nora");
    expect(drawnFirst.row).toContain("New note");
    expect(palette.chosen.map((item) => item.id)).toEqual(["1-projects/working-with-nora.md"]);
  });

  test("the heading and \"See all\" change with the rows, not before them", () => {
    const palette = mount(DESKTOP, { onSeeAll: () => {} });
    const input = palette.find("palette-input") as HTMLInputElement;
    const between = { heading: false, seeAll: true };
    act(() => {
      flushSync(() => {
        setter.call(input, "nora");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      between.heading = document.body.textContent!.includes("Recent");
      between.seeAll = document.body.textContent!.includes("See all");
    });
    expect(between).toEqual({ heading: true, seeAll: false });
    expect(document.body.textContent).not.toContain("Recent");
    expect(document.body.textContent).toContain("See all");
  });

  test("typing on instead takes the Enter back", () => {
    const palette = mount(DESKTOP);
    const input = palette.find("palette-input") as HTMLInputElement;
    const typed = (value: string) =>
      flushSync(() => {
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
    act(() => {
      typed("nor");
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      typed("nora");
    });
    expect(palette.chosen).toEqual([]);
  });
});
