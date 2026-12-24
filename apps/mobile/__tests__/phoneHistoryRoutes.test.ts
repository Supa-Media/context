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
 * first two tests; dropping `usePhoneHistoryEnd` fails the last.
 */

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { phoneBackLevels } from "../features/console/home/phoneBack";
import { previousPage, resetPhoneHistory, usePhoneHistory, usePhoneHistoryEnd } from "../features/console/home/phoneHistory";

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
