/**
 * @jest-environment jsdom
 */

/** Meetings stays in reach before the first meeting. Record uses the same action as New. */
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

test("first meeting starts from Home without opening history or showing an empty count", () => {
  const record = jest.fn();
  const history = jest.fn();
  const row = home([], { onMeetings: history, onRecord: record })!;
  expect(row.textContent).toBe("Meetings");
  expect(document.body.textContent).not.toContain("Pinned");
  act(() => document.querySelector<HTMLElement>('[data-testid="phone-meeting-record"]')!.click());
  expect(record).toHaveBeenCalledTimes(1);
  expect(history).not.toHaveBeenCalled();
  act(() => row.click());
  expect(history).toHaveBeenCalledTimes(1);
});

test("a recording has no second Record button", () => {
  home([], { onMeetings: jest.fn(), onRecord: jest.fn(), recording: { title: "Planning", paused: true, onOpen: jest.fn() } });
  expect(document.querySelector('[data-testid="phone-meeting-record"]')).toBeNull();
});

test("no row without a page to open", () => {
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

test("the count includes a meeting filed away from Meetings by its front matter", () => {
  const source = {
    notes: [
      { path: "projects/launch.md", title: "Launch", noteType: "meeting", lede: null, tags: [] },
      { path: "projects/tasks.md", title: "Tasks", noteType: "list", lede: null, tags: [] },
    ],
    folders: ["projects"],
    shared: new Set(),
  };
  expect(home([], { onMeetings: jest.fn(), source })?.getAttribute("aria-label")).toBe("Meetings, 1");
});
