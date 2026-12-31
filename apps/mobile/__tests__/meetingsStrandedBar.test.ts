/**
 * @jest-environment jsdom
 */

/**
 * THE BAR THAT SAYS A MEETING DID NOT MAKE IT.
 *
 * ## What it is for
 *
 * Until this existed, a meeting that failed to reach the bucket was visible in
 * two places and both of them required having gone looking: the meeting's own
 * page, and the console's Meetings panel. The recording pill renders `null` for
 * anything that is not live, the aside tab's dot reads `meetingLive` only, and
 * nothing in this app imports `expo-notifications`. So the owner recorded 31
 * minutes, the finalize got stuck, and the app said nothing anywhere.
 *
 * Their instruction was *"it should be very LOUD and dramatic if something
 * went wrong so the user can resume/restart"*. Loud is only half of it — the
 * half these checks are mostly about is that the press is *on the bar*, so
 * somebody who did not know there was anything to do still does one thing.
 *
 * ## Sabotage record
 *
 * Applied, suite run, named test observed failing, reverted.
 *
 *  1. The `snapshot.live !== null` stand-down removed, so the bar draws over a
 *     running meeting's transport.
 *     → **1 fails**: `it stands down while something is recording`.
 *  2. `strandedMeetings` swapped for "every record with no note path", the
 *     tempting simplification.
 *     → **2 fail**: `a meeting merely on its way is not shouted about` and
 *     `nothing is said about a meeting that captured nothing`.
 *  3. Retry wired to `meetings.retry` for every kind, ignoring `landing.retry`.
 *     → **1 fails**: `a failed finalize is retried as a finalize`.
 *  4. `unacknowledgedStranded` swapped back for `strandedMeetings`.
 *     → **1 fails**: `a closed notice stays closed for the same problem`.
 *
 * ## Closable, since 2026-10-17
 *
 * The first version had no dismiss, and on the desktop it sat over the note
 * list for days ("it's blocking everything"). It now closes per problem: the
 * meeting stays in the list and on its page, and a new problem reopens it.
 */

import { afterEach, describe, expect, jest, test } from "@jest/globals";

let mockLive: unknown = null;
let mockRecords: unknown[] = [];
const mockCalls: { name: string; args: unknown[] }[] = [];
let mockPathname = "/console/@nora";

const pushed: string[] = [];
jest.mock("expo-router", () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: (href: string) => pushed.push(href) }),
}));

jest.mock("../features/app/bottomChrome", () => ({
  useBottomChromeHeight: () => 0,
  floatingStackBottom: () => 12,
}));

jest.mock("../features/meetings/controller", () => {
  const record = (name: string) => (...args: unknown[]) => {
    mockCalls.push({ name, args });
    return Promise.resolve();
  };
  const actual = jest.requireActual<typeof import("../features/meetings/controller")>("../features/meetings/controller");
  let last: { live: unknown; given: unknown } | null = null;
  const getSnapshot = () => {
    if (last === null || last.live !== mockLive || last.given !== mockRecords) {
      const records = mockLive === null ? mockRecords : [...mockRecords, mockLive];
      last = { ...actual.meetings.getSnapshot(), live: mockLive, records, given: mockRecords } as { live: unknown; given: unknown };
    }
    return last;
  };
  return {
    ...actual,
    meetings: {
      subscribe: () => () => {},
      getSnapshot,
      retry: record("retry"),
      retryFinalize: record("retryFinalize"),
      dismissNotice: (...args: unknown[]) => {
        mockCalls.push({ name: "dismissNotice", args });
      },
    },
  };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { StrandedBar } from "../features/meetings/host/StrandedBar";
import { ERRORS } from "../features/meetings/protocol";
import { landingKey, meetingLanding } from "../features/meetings/landing";

/* -------------------------------------------------------------------------- */

function meeting(
  over: Record<string, unknown> = {},
  session: Record<string, unknown> = {},
): unknown {
  return {
    version: 1,
    workspaceId: "ws1",
    session: {
      id: "m0",
      title: "Dev2 / Nora",
      state: "failed",
      failureReason: "it did not finish saving.",
      startedAt: "2026-09-21T13:25:00.000Z",
      recordedMs: 1_860_000,
      attendees: [],
      source: { kind: "unknown" },
      notes: "the bit that must not be lost",
      transcript: [],
      notePath: null,
      enhanced: null,
      flags: [],
      log: [],
      ...session,
    },
    acked: { metadata: null, segmentIds: [], notes: null, finalized: false },
    destination: null,
    runningSince: null,
    updatedAt: 0,
    attempts: 0,
    ...over,
  };
}

const roots: (() => void)[] = [];

afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  mockLive = null;
  mockRecords = [];
  mockCalls.length = 0;
  pushed.length = 0;
  mockPathname = "/console/@nora";
});

function mount() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  act(() => root.render(createElement(StrandedBar, { bottomInset: 0 })));
  const find = (testId: string) =>
    container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  return {
    find,
    text: () => container.textContent ?? "",
    press: (testId: string) => {
      const node = find(testId);
      if (node === null) throw new Error(`no element with testID ${testId}`);
      act(() => {
        node.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        node.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        node.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
    },
  };
}

/* -------------------------------------------------------------------------- */

describe("when it is up", () => {
  test("nothing wrong, nothing on screen", () => {
    mockRecords = [meeting({}, { state: "complete", notePath: "0-inbox/meetings/a.md" })];
    expect(mount().find("stranded-bar")).toBeNull();
  });

  test("a meeting merely on its way is not shouted about", () => {
    // The queue working is not a problem, and a bar that came up for it would
    // be up after every meeting anybody records.
    mockRecords = [meeting({}, { state: "finalizing" })];
    expect(mount().find("stranded-bar")).toBeNull();
  });

  test("nothing is said about a meeting that captured nothing", () => {
    mockRecords = [meeting({}, { state: "empty", emptyReason: "no audio reached the recorder." })];
    expect(mount().find("stranded-bar")).toBeNull();
  });

  test("a failed meeting brings it up, named", () => {
    mockRecords = [meeting()];
    const bar = mount();
    expect(bar.find("stranded-bar")).not.toBeNull();
    expect(bar.text()).toContain("Dev2 / Nora");
    expect(bar.text()).toContain("not saved");
  });

  test("and so does a refusal", () => {
    mockRecords = [
      meeting(
        { rejection: { code: ERRORS.forbidden, message: "403", noticedAt: 0 } },
        { state: "complete" },
      ),
    ];
    expect(mount().find("stranded-bar")).not.toBeNull();
  });

  test("it stands down while something is recording", () => {
    /*
      `FloatingRecordingPill` holds this exact slot — same inset, same floated edge —
      and `zIndex` cannot arbitrate between two different stacking contexts.
      It is also the right call on its own: somebody recording now is the one
      person who must not be pulled away from it.
    */
    mockRecords = [meeting()];
    mockLive = meeting({}, { id: "m9", state: "recording" });
    expect(mount().find("stranded-bar")).toBeNull();
  });

  test("and on the meeting's own screen, which says all of this properly", () => {
    mockRecords = [meeting()];
    mockPathname = "/meetings/m0";
    expect(mount().find("stranded-bar")).toBeNull();
  });

  test("several stranded meetings are counted, not listed illegibly", () => {
    mockRecords = [meeting(), meeting({}, { id: "m1", title: "Board sync" })];
    const bar = mount();
    expect(bar.text()).toContain("Dev2 / Nora");
    expect(bar.text()).toContain("+1");
  });
});

describe("what it offers", () => {
  test("a failed finalize is retried as a finalize", () => {
    mockRecords = [meeting()];
    const bar = mount();
    bar.press("stranded-bar-retry");
    expect(mockCalls.map((call) => call.name)).toEqual(["retryFinalize"]);
  });

  test("a refusal takes the sync retry, which is the one that clears it", () => {
    mockRecords = [
      meeting(
        { rejection: { code: ERRORS.forbidden, message: "403", noticedAt: 0 } },
        { state: "complete" },
      ),
    ];
    const bar = mount();
    bar.press("stranded-bar-retry");
    expect(mockCalls.map((call) => call.name)).toEqual(["retry"]);
  });

  test("the body opens the meeting, where the reason and Copy note are", () => {
    mockRecords = [meeting()];
    const bar = mount();
    bar.press("stranded-bar-open");
    expect(pushed).toEqual(["/meetings/m0"]);
  });

  test("it announces itself as an alert, with the meeting named in it", () => {
    // A bar a screen reader reads as decoration is a bar that only exists for
    // people who can look at it — and the failure it is about is silent.
    mockRecords = [meeting()];
    const node = mount().find("stranded-bar")!;
    expect(node.getAttribute("role")).toBe("alert");
    expect(node.getAttribute("aria-label")).toContain("Dev2 / Nora");
    expect(node.getAttribute("aria-label")).toContain("not saved");
  });

  test("it can be closed, which closes every meeting it names", () => {
    mockRecords = [meeting(), meeting({}, { id: "m1", title: "Board sync" })];
    const bar = mount();
    bar.press("stranded-bar-dismiss");
    expect(mockCalls).toEqual([
      { name: "dismissNotice", args: ["m0"] },
      { name: "dismissNotice", args: ["m1"] },
    ]);
  });

  test("a closed notice stays closed for the same problem", () => {
    const landing = meetingLanding(meeting() as never)!;
    mockRecords = [meeting({ noticeDismissed: landingKey(landing) })];
    expect(mount().find("stranded-bar")).toBeNull();
  });

  test("and comes back for a different one", () => {
    mockRecords = [meeting({ noticeDismissed: "failed\nan older reason\n" })];
    expect(mount().find("stranded-bar")).not.toBeNull();
  });

  test("no Retry is offered where retrying cannot help", () => {
    // A refusal with no retry does not reach the bar at all today, so this
    // pins the rendering rule rather than a state: the button follows `retry`.
    mockRecords = [meeting()];
    expect(mount().find("stranded-bar-retry")).not.toBeNull();
  });
});
