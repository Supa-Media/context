/**
 * @jest-environment jsdom
 */

/**
 * The Link dialog on a wide window (SUPA-344): it can be closed by hand, one
 * row at a time looks picked, an empty list takes no room, and its top is held
 * still while the list fills.
 *
 * SABOTAGE: `picked={index === 0}` fails the tint; drawing the list with no
 * rows fails "takes no room"; dropping `closable` or `fullHeight` fails theirs.
 */

import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { LinkSheet } from "../features/console/files/LinkSheet";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => void)[] = [];
beforeEach(() => {
  // What react-native-web reads the window's size from; jsdom says 0.
  for (const [side, size] of [["clientWidth", 1440], ["clientHeight", 900]] as const) {
    Object.defineProperty(document.documentElement, side, { configurable: true, value: size });
  }
  act(() => void window.dispatchEvent(new Event("resize")));
});
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-testid^="link-sheet-row-"]')];
const tint = (row: HTMLElement) => getComputedStyle(row).backgroundColor;

async function open() {
  let cancelled = 0;
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  cleanups.push(() => act(() => root.unmount()));
  const initialMetrics = { frame: { x: 0, y: 0, width: 1440, height: 900 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
  const sheet = createElement(LinkSheet, {
    words: "the plan",
    paths: ["Plan one.md", "Plan two.md"],
    self: null,
    onPick: () => {},
    onCancel: () => void (cancelled += 1),
  });
  await act(async () => root.render(createElement(SafeAreaProvider, { initialMetrics }, sheet)));
  const field = byId("link-sheet-field") as HTMLInputElement;
  const type = (words: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, words);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  return { field, type, cancelled: () => cancelled };
}

test("an × closes it", async () => {
  const { cancelled } = await open();
  await act(async () => byId("dialog-close")!.click());
  expect(cancelled()).toBe(1);
});

test("an empty list takes no room, and comes and goes with the words", async () => {
  const { type } = await open();
  expect(byId("link-sheet-list")).toBeNull();
  await type("plan");
  expect(byId("link-sheet-list")).not.toBeNull();
  await type("");
  expect(byId("link-sheet-list")).toBeNull();
});

test("the one row that looks picked is the first, then whichever Tab reaches", async () => {
  const { field, type } = await open();
  await type("plan");
  const plain = tint(rows()[1]!);
  const picked = () => rows().map((row) => tint(row) !== plain);
  expect(rows()).toHaveLength(3);
  expect(rows().map((row, at) => (at === 1 ? false : tint(row) !== plain))).toEqual([true, false, false]);
  await act(async () => rows()[2]!.focus());
  expect(picked()).toEqual([false, false, true]);
  await act(async () => field.focus());
  expect(picked()).toEqual([true, false, false]);
});

test("its top is placed for the full list, not for what it holds", async () => {
  const { type } = await open();
  const scrim = byId("link-sheet")!.parentElement!;
  const placed = () => [getComputedStyle(scrim).justifyContent, getComputedStyle(scrim).paddingTop];
  expect(placed()).toEqual(["flex-start", "210px"]);
  await type("plan");
  expect(placed()).toEqual(["flex-start", "210px"]);
});
