import assert from "node:assert/strict";
import { test } from "node:test";
import { dragsWindow } from "./drag.ts";

/** An element that only answers which of these selectors it sits inside. */
const inside = (...matches) => ({
  closest: (selector) => (matches.some((match) => selector.split(",").includes(match)) ? {} : null),
});
const press = (over = {}) => ({
  button: 0,
  clientY: 10,
  defaultPrevented: false,
  ctrlKey: false,
  target: inside(),
  ...over,
});

test("the empty top bar moves the window", () => {
  assert.equal(dragsWindow(press()), true);
});

test("things for pressing, and things below the bar, do not", () => {
  for (const over of [
    { target: inside("button") },
    { target: inside("input") },
    { target: inside("[data-tauri-drag-region=false]") },
    { clientY: 45 },
    { button: 2 },
    { ctrlKey: true },
    { defaultPrevented: true },
    { target: null },
  ]) {
    assert.equal(dragsWindow(press(over)), false, JSON.stringify(over));
  }
});
