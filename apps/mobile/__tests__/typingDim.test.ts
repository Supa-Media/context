/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { TYPING_RESTS_MS, useTypingDim } from "../features/design/typingDim.web";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * While somebody types in a note the rest of the window steps back (UI guide
 * 12). The cost of getting this wrong is a window left dim, so every way back
 * is held here.
 */
const typing = () => document.documentElement.hasAttribute("data-typing");
let root: Root;

beforeEach(() => {
  jest.useFakeTimers();
  document.body.innerHTML = '<div id="app"></div><div class="cm-content"><p id="line"></p></div><input id="search" />';
  root = createRoot(document.getElementById("app")!);
  act(() => root.render(createElement(function Bar() { useTypingDim(); return null; })));
});
afterEach(() => {
  act(() => root.unmount());
  jest.useRealTimers();
});

const input = (id: string) => document.getElementById(id)!.dispatchEvent(new Event("input", { bubbles: true }));

describe("the window while somebody types", () => {
  test("steps back for a key in the note, and not for one in a search field", () => {
    input("search");
    expect(typing()).toBe(false);
    input("line");
    expect(typing()).toBe(true);
  });

  test("comes back when the pointer moves, is pressed, or the caret leaves the note", () => {
    for (const event of ["pointermove", "pointerdown", "focusout"]) {
      input("line");
      expect(typing()).toBe(true);
      document.getElementById("line")!.dispatchEvent(new Event(event, { bubbles: true }));
      expect(`${event}: ${typing()}`).toBe(`${event}: false`);
    }
  });

  test("comes back by itself a few seconds after the last key, not the first", () => {
    input("line");
    jest.advanceTimersByTime(TYPING_RESTS_MS - 1);
    input("line");
    jest.advanceTimersByTime(TYPING_RESTS_MS - 1);
    expect(typing()).toBe(true);
    jest.advanceTimersByTime(1);
    expect(typing()).toBe(false);
  });

  test("is never left behind when the note closes mid-word", () => {
    input("line");
    act(() => root.unmount());
    expect(typing()).toBe(false);
    root = createRoot(document.getElementById("app")!);
  });
});
