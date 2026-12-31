/**
 * @jest-environment jsdom
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

/**
 * ONE INDICATOR PER SURFACE, AND IT IS THE ONE YOU CAN WORK IN.
 *
 * The floating recording pill is mounted above every route because "a recording
 * with no visible indicator is a bug and not a mode"
 * (`docs/decisions/meetings.md`). The console's right panel is now a place a
 * meeting is *worked* — named, noted in, stopped — with the note still open
 * beside it, and when that panel is folded the console keeps the clock in its
 * title bar. A bar floating over the note while the console shows the same
 * meeting is the duplicate chrome this feature has already fought twice: the
 * bar yields on the meeting's own screen, and the microphone yields to the bar.
 *
 * `features/meetings/carried.ts` is how the two agree without either knowing
 * where the other is mounted — the bar is above the console in the tree, so a
 * provider cannot reach it, which is `bottomChrome.ts`'s argument verbatim.
 *
 * **This file exists because the sabotage pass found the guard unheld.**
 * Removing `|| carried` from the bar's yield broke nothing in the suite: the
 * console's own tests do not mount the bar, and the bar's tests do not mount a
 * console. That is exactly the shape `docs/decisions/testing.md` refuses — a
 * guard nobody has checked is not a guard.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. `|| carried` dropped from `FloatingRecordingPill`'s yield.
 *     → `a surface that is already showing the meeting takes the pill down`
 *     fails, with two indicators for one recording.
 *  2. `useCarriesMeeting`'s cleanup dropped, so the claim survives the console.
 *     → `and the claim goes with the surface that made it` fails — which is
 *     the state where a phone-width route after a console has no indicator at
 *     all, the failure the bar exists to prevent.
 *  3. `setMeetingCarried` notifying unconditionally rather than on a change.
 *     → `publishing the same answer twice wakes nobody` fails.
 */

// `mock`-prefixed so `jest.mock`'s hoisted factory may close over it.
let mockLive: unknown = null;

jest.mock("../features/meetings/controller", () => {
  const actual = jest.requireActual<typeof import("../features/meetings/controller")>("../features/meetings/controller");
  let last: { live: unknown } | null = null;
  const getSnapshot = () => {
    if (last === null || last.live !== mockLive) last = { ...actual.meetings.getSnapshot(), live: mockLive, records: mockLive === null ? [] : [mockLive] } as { live: unknown };
    return last;
  };
  return { ...actual, meetings: { subscribe: () => () => {}, getSnapshot } };
});

jest.mock("expo-router", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  usePathname: () => "/console/@nora",
  useGlobalSearchParams: () => ({}),
}));

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { FloatingRecordingPill } from "../features/meetings/host/RecordingPill";
import {
  meetingCarried,
  setMeetingCarried,
  subscribeMeetingCarried,
  useCarriesMeeting,
} from "../features/meetings/carried";

function recording() {
  return {
    session: {
      id: "m1",
      title: "Pricing sync",
      state: "recording",
      startedAt: new Date(Date.now() - 60_000).toISOString(),
      recordedMs: 0,
      attendees: [],
      source: { kind: "in-person" },
      notes: "",
      transcript: [],
      notePath: null,
      enhanced: null,
      log: [],
    },
    runningSince: new Date(Date.now() - 60_000).toISOString(),
    destination: null,
  };
}

const roots: (() => void)[] = [];

afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  mockLive = null;
  setMeetingCarried(false);
});

function mount(element: Parameters<typeof createRoot>[0] extends never ? never : ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => {
    root.render(element);
  });
  return {
    container,
    pill: () => container.querySelector('[data-testid="recording-pill"]'),
    rerender: (next: ReturnType<typeof createElement>) => act(() => root.render(next)),
  };
}

/** A console, as far as this claim is concerned: something that says it carries one. */
function Carrier({ carries }: { carries: boolean }) {
  useCarriesMeeting(carries);
  return null;
}

/* -------------------------------------------------------------------------- */

describe("the pill and the surface that is already showing the meeting", () => {
  test("with nothing claiming it, the pill is the indicator", () => {
    mockLive = recording();
    const app = mount(createElement(FloatingRecordingPill, {}));
    expect(app.pill()).not.toBeNull();
  });

  test("a surface that is already showing the meeting takes the pill down", () => {
    mockLive = recording();
    const app = mount(createElement(FloatingRecordingPill, {}));
    expect(app.pill()).not.toBeNull();

    act(() => setMeetingCarried(true));
    expect(app.pill()).toBeNull();
  });

  test("and it comes straight back when that surface stops carrying it", () => {
    mockLive = recording();
    const app = mount(createElement(FloatingRecordingPill, {}));
    act(() => setMeetingCarried(true));
    act(() => setMeetingCarried(false));
    expect(app.pill()).not.toBeNull();
  });

  test("a claim with nothing recording behind it draws no pill either way", () => {
    const app = mount(createElement(FloatingRecordingPill, {}));
    expect(app.pill()).toBeNull();
    act(() => setMeetingCarried(true));
    expect(app.pill()).toBeNull();
  });
});

describe("the claim belongs to whatever made it", () => {
  test("a surface with a panel claims the meeting while it is mounted", () => {
    const app = mount(createElement(Carrier, { carries: true }));
    expect(meetingCarried()).toBe(true);
    app.rerender(createElement(Carrier, { carries: false }));
    expect(meetingCarried()).toBe(false);
  });

  test("and the claim goes with the surface that made it", () => {
    /*
      The failure this half prevents is the opposite of the one above and is
      worse: a console unmounts, nothing publishes `false`, and the next route
      — a phone-width screen with no panel at all — shows a running meeting
      with no indicator anywhere.
    */
    const app = mount(createElement(Carrier, { carries: true }));
    expect(meetingCarried()).toBe(true);
    roots.pop()!();
    expect(meetingCarried()).toBe(false);
    expect(app.container.isConnected).toBe(false);
  });

  test("publishing the same answer twice wakes nobody", () => {
    // The store is read on every render of the pill; a version that notified
    // unconditionally would re-render it on every render of the console.
    let woken = 0;
    const stop = subscribeMeetingCarried(() => {
      woken += 1;
    });
    setMeetingCarried(true);
    setMeetingCarried(true);
    setMeetingCarried(false);
    stop();
    expect(woken).toBe(2);
  });
});
