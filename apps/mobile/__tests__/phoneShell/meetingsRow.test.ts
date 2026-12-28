/**
 * @jest-environment jsdom
 */

/**
 * Every meeting is one row from the phone's Home, the first thing under Pinned
 * (the mock approved on 2026-12-27). Nobody who has never had one is shown it.
 *
 * SABOTAGE: drawing the row whenever `onMeetings` is given fails the last test.
 */

import { afterEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { PhoneNotes } from "../../features/console/phoneShell/PhoneNotes";

const undo: (() => void)[] = [];
afterEach(() => undo.splice(0).forEach((each) => each()));

function home(paths: string[], extra: Record<string, unknown> = {}) {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  undo.push(() => (act(() => root.unmount()), container.remove()));
  const source = { notes: paths.map((path) => ({ path, title: path, lede: null, tags: [] })), folders: [], shared: new Set() };
  act(() => root.render(createElement(PhoneNotes, { source, pins: [], recents: [], opened: [], entries: [], isMe: () => true, ready: true, opening: null, onOpen: () => {}, ...extra } as never)));
  return container.querySelector<HTMLElement>('[data-testid="phone-meetings-row"]');
}

const TWO = ["0-inbox/meetings/2026-12-18-pricing.md", "0-inbox/meetings/2026-12-20-hiring.md", "groceries.md"];

test("one row, with how many there are, that opens them", () => {
  let opened = 0;
  const row = home(TWO, { onMeetings: () => (opened += 1) })!;
  expect(row.getAttribute("aria-label")).toBe("Meetings, 2");
  act(() => row.click());
  expect(opened).toBe(1);
});

test("no number where the page lists more than are here", () => {
  expect(home(TWO, { onMeetings: () => {}, countMeetings: false })!.textContent).toBe("Meetings");
});

test("and no row for somebody with no meetings, or with no page to open", () => {
  expect(home(["groceries.md"], { onMeetings: () => {} })).toBeNull();
  expect(home(TWO)).toBeNull();
});

test("the meeting recording now leads Today, even with nothing else written today", () => {
  let opened = 0;
  home(TWO, { recording: { title: "Pricing", paused: false, onOpen: () => (opened += 1) } });
  const row = document.querySelector<HTMLElement>('[data-testid="phone-recording-row"]')!;
  expect(row.textContent).toBe("PricingRecording");
  expect(document.body.textContent).toContain("TodayPricing");
  act(() => row.click());
  expect(opened).toBe(1);
});
