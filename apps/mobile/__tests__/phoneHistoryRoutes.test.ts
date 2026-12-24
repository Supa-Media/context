/**
 * @jest-environment jsdom
 */

/**
 * THE HISTORY OUTLIVES THE PAGE.
 *
 * SUPA-343, fix 2. Every address is its own route, so opening a note from
 * Notes unmounts one page and mounts another. The history used to start over
 * with each, so ‹ on a note opened from Notes said "Folders". `phoneHistory.test.ts`
 * records visits by hand and could not see it; this mounts pages as the app does.
 *
 * SABOTAGE: resetting in `usePhoneHistory`'s own mount or cleanup fails the
 * first two tests; dropping `usePhoneHistoryEnd` fails "the console going";
 * `movePage` doing nothing fails the three about a move.
 */

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { phoneBackLevels } from "../features/console/home/phoneBack";
import { movePage, previousPage, resetPhoneHistory, usePhoneHistory, usePhoneHistoryEnd } from "../features/console/home/phoneHistory";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Page({ path }: { path: string }) {
  usePhoneHistory(path, "w1");
  return null;
}

/** The console around the pages; `key` is the route, so another address is another page. */
function Console({ path }: { path: string }) {
  usePhoneHistoryEnd();
  return createElement(Page, { key: path, path });
}

let root: Root;
const go = (path: string) => act(() => root.render(createElement(Console, { path })));
const back = (path: string) => phoneBackLevels(path === "" ? null : path, false, "inbox", false, previousPage()).at(-1)?.label;

beforeEach(() => {
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  resetPhoneHistory();
});

test("a note opened from Notes says Notes", () => {
  go("");
  go("people.md");
  expect(back("people.md")).toBe("Notes");
});

test("a note opened from another note says that note, one page at a time", () => {
  go("");
  go("reading/romans-8.md");
  go("people.md");
  expect(back("people.md")).toBe("romans-8");
  go("reading/romans-8.md");
  expect(back("reading/romans-8.md")).toBe("Notes");
});

test("a note opened straight from its address still goes up to its folder", () => {
  go("reading/romans-8.md");
  expect(back("reading/romans-8.md")).toBe("Reading");
});

test("the console going forgets every page", () => {
  go("");
  go("people.md");
  act(() => root.render(null));
  expect(previousPage()).toBeNull();
  go("people.md");
  expect(previousPage()).toBeNull();
});

test("a renamed note leaves its old name nowhere to go back to", () => {
  go("");
  go("untitled.md");
  movePage("untitled.md", "psalm-23.md", "w1");
  go("psalm-23.md");
  expect(back("psalm-23.md")).toBe("Notes");
  // And from a page opened after it.
  go("people.md");
  movePage("psalm-23.md", "psalm-24.md", "w1");
  expect(previousPage()).toBe("psalm-24.md");
});

test("a note shown at its new path before the move lands is one page, not two", () => {
  go("");
  go("untitled.md");
  go("psalm-23.md");
  movePage("untitled.md", "psalm-23.md", "w1");
  expect(back("psalm-23.md")).toBe("Notes");
});

test("a moved folder takes the pages inside it along, and only those", () => {
  go("reading");
  go("reading/romans-8.md");
  go("reading-list.md");
  go("people.md");
  movePage("reading", "archive/reading", "w1");
  expect(previousPage()).toBe("reading-list.md");
  go("reading-list.md");
  expect(previousPage()).toBe("archive/reading/romans-8.md");
});

test("a move that lands after switching workspace renames nothing here", () => {
  go("people.md");
  go("work.md");
  movePage("people.md", "friends.md", "w2");
  expect(previousPage()).toBe("people.md");
});
