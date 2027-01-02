/**
 * @jest-environment jsdom
 */

/**
 * The sign at a thread's foot as it is drawn (`packages/mail/screens/app/parts/ThreadSign.tsx`, SUPA-290): it ends by itself, it is
 * said to a screen reader, and under reduced motion the face is still.
 *
 * Sabotage, each confirmed to fail a case here: the timer dropped from `ThreadSign` → "it goes when its time is up";
 * `reduced` ignored in `useWorkingLook` → "a still face"; `aria-hidden` dropped from the time → "the time counts up".
 */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AccessibilityInfo } from "react-native";
import { ThreadSign } from "../../../../packages/mail/screens/app/parts/ThreadSign";
import type { BotNow } from "../../../../packages/mail/screens/app/data/signs";
import type { MessageRow } from "../../../../packages/mail/screens/app/data/types";
import { ME, PEOPLE } from "../../../../packages/mail/screens/app/fake/people";
import { ThemeProvider } from "../../features/design/theme";

let root: Root;
let host: HTMLElement;
const START = Date.parse("2026-06-16T18:15:00Z");
const mine: MessageRow = { message: "m", at: new Date(START - 60_000).toISOString(), from: ME, to: "marlow", kind: "note", text: "Words", reply_to: null };
const show = async (now: BotNow, reduced = false) => {
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(reduced);
  await act(async () => root.render(createElement(ThemeProvider, null, createElement(ThreadSign, { thread: "n:t_1", closed: false, talk: [mine], me: ME, bots: [{ party: PEOPLE.marlow!, now }] }))));
};
const sign = () => host.querySelector<HTMLElement>('[data-testid="agent-mail-sign"]')!;
const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));
const pupils = () => [...sign().querySelectorAll("ellipse")].map((each) => each.getAttribute("cx")).join();

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  jest.useFakeTimers({ now: START });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  jest.useRealTimers();
  jest.restoreAllMocks();
});
const working: BotNow = { here: true, work: [{ thread: "n:t_1", how: "main", since: START, until: START + 90_000, step: "Checking the crane bookings" }] };

test("the bot's step beside its face, said politely with the bot's name", async () => {
  await show(working);
  expect(sign().textContent).toBe("Checking the crane bookings");
  expect(sign().getAttribute("aria-live")).toBe("polite");
  expect(sign().getAttribute("aria-label")).toBe("Marlow: Checking the crane bookings");
});

test("the time counts up beside the words, and a screen reader is not told every second", async () => {
  await show(working);
  await pass(3_000);
  const time = host.querySelector('[data-testid="agent-mail-worked"]')!;
  expect(time.textContent!.trim()).toBe("3s");
  expect(time.getAttribute("aria-hidden")).toBe("true");
  await pass(62_000);
  expect(host.querySelector('[data-testid="agent-mail-worked"]')!.textContent!.trim()).toBe("1m\u00a05s");
  expect(sign().getAttribute("aria-label")).toBe("Marlow: Checking the crane bookings");
});

test("it goes when its time is up, with nothing arriving to say so", async () => {
  await show(working);
  await pass(89_000);
  expect(sign().textContent).not.toBe("");
  await pass(2_000);
  expect(sign().textContent).toBe("");
});

test("the eyes move while it works, and a still face under reduced motion says the same words", async () => {
  await show(working);
  const rest = pupils();
  await pass(700);
  expect(pupils()).not.toBe(rest);
  await act(async () => root.unmount());
  root = createRoot(host);
  await show(working, true);
  await pass(700);
  expect(pupils()).toBe(rest);
  expect(sign().textContent).toBe("Checking the crane bookings");
});
