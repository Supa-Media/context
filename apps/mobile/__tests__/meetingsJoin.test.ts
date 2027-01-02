/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { setCallAudioStorage, noteCallAudioShare } from "../features/recordings/callAudioMemory";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * Join and take notes, for a meeting on the person's calendar
 * (docs/decisions/meetings/joining-from-the-calendar.md).
 *
 * The press does two things, and the order between them is the whole design:
 * where this build hears the call with no share prompt, the call opens in the
 * same press; where a browser's prompt needs the press, the call waits for the
 * live card. And a meeting with no call link never opens anything.
 *
 * ## Sabotage record
 *
 * Each applied, suite run, named test failed, reverted.
 *
 *  1. The `!systemAudioNeedsPicker` guard dropped from the flow. → `a browser
 *     that needs its share prompt does not spend the press on the call` fails.
 *  2. `joinStartInput` keeping the person themself among the guests. → `the
 *     meeting is named after the event, with its guests` fails.
 *  3, 4. (The next-up pill's two checks left with the pill, Dec 9 2026.)
 *  5. `mergeAnswer` dropping the meetings kept for an unanswered calendar. →
 *     `a meeting from B is kept when B is in unanswered` fails.
 *  6. `AsideStrip` drawing the card while the Meetings tab is open. → `the card
 *     is down while the panel shows Meetings` fails.
 *  7. `AsideStrip` not lighting the calendar icon while the card shows. → `the
 *     calendar icon is lit while the card points at it` fails.
 */

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
  useFocusEffect: () => {},
  useLocalSearchParams: () => ({}),
  useGlobalSearchParams: () => ({}),
  usePathname: () => "/",
}));

/* eslint-disable @typescript-eslint/no-require-imports */
const { Linking } = require("react-native") as typeof import("react-native");
const { useMeetingFlow } = require("../features/meetings/host/useMeetingFlow") as typeof import("../features/meetings/host/useMeetingFlow");
const { meetings } = require("../features/meetings/controller") as typeof import("../features/meetings/controller");
const { fakeGateway } = require("../features/meetings/fakeGateway") as typeof import("../features/meetings/fakeGateway");
const { fakeRecorder } = require("../features/meetings/capture/fake") as typeof import("../features/meetings/capture/fake");
const { memoryStore } = require("../features/offline/memory") as typeof import("../features/offline/memory");
const { joinStartInput } = require("../features/meetings/join") as typeof import("../features/meetings/join");
const { setScheduledMeetings, clearScheduledMeetings, mergeAnswer } = require("../features/meetings/scheduled") as typeof import("../features/meetings/scheduled");
const { setShellMeetingsOff } = require("../features/meetings/shellCalendar") as typeof import("../features/meetings/shellCalendar");
const { AsideStrip } = require("../features/console/aside/AsideStrip") as typeof import("../features/console/aside/AsideStrip");
const { MeetingPage } = require("../features/meetings/host/MeetingPage") as typeof import("../features/meetings/host/MeetingPage");
const { MeetingsTab } = require("../features/meetings/host/MeetingsTab") as typeof import("../features/meetings/host/MeetingsTab");
/* eslint-enable @typescript-eslint/no-require-imports */

type CalendarEvent = import("../features/meetings/protocol").CalendarEvent & { account?: string };

const OWN = { slug: "testagent1", kind: "personal", role: "owner" };

function meeting(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
  return {
    id: "nora@example.test:lw",
    title: "Leadership Weekly",
    startsAt: new Date(Date.now() + 4 * 60_000).toISOString(),
    endsAt: new Date(Date.now() + 64 * 60_000).toISOString(),
    attendees: [
      { name: "Nora", email: "nora@example.test", self: true, via: "calendar" },
      { name: "Zay", email: "zay@example.test", via: "calendar" },
    ],
    conferenceUrl: "https://meet.google.com/abc-defg-hij",
    account: "nora@example.test",
    ...overrides,
  };
}

function mount(element: ReactElement): () => void {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => root.render(element));
  return () => {
    act(() => root.unmount());
    host.remove();
  };
}

function press(testId: string): void {
  const target = document.body.querySelector(`[data-testid="${testId}"]`);
  if (target === null) throw new Error(`no control named ${testId}`);
  act(() => {
    target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1));
  });
}

async function configure(capability?: Parameters<typeof fakeRecorder>[0]) {
  await act(async () => {
    meetings.reset();
    await meetings.configure({
      workspaceId: "ws-1",
      store: memoryStore(),
      gateway: fakeGateway(),
      recorder: fakeRecorder(capability),
      device: { platform: "web" },
      persistDebounceMs: 0,
    });
  });
}

function Harness({ event }: { event: CalendarEvent }): ReactElement {
  const flow = useMeetingFlow({ contexts: [OWN], onStarted: () => {} });
  return createElement(
    "div",
    null,
    createElement("button", { "data-testid": "join", onClick: () => flow.joinMeetingFlow(event) }, "Join"),
    flow.sheet,
  );
}

let opened: string[] = [];
beforeEach(() => {
  opened = [];
  jest.spyOn(Linking, "openURL").mockImplementation(async (url: string) => {
    opened.push(url);
    return true;
  });
  document.body.replaceChildren();
});
afterEach(() => {
  jest.restoreAllMocks();
  setCallAudioStorage(undefined);
  clearScheduledMeetings();
});

describe("what a join records", () => {
  test("the meeting is named after the event, with its guests", () => {
    const input = joinStartInput(meeting());
    expect(input.title).toBe("Leadership Weekly");
    expect(input.attendees?.map((a) => a.name)).toEqual(["Zay"]);
    expect(input.source).toEqual({ kind: "meet", url: "https://meet.google.com/abc-defg-hij", calendarEventId: "nora@example.test:lw" });
  });

  test("a meeting with no call link is in person", () => {
    expect(joinStartInput(meeting({ conferenceUrl: undefined })).source).toEqual({ kind: "in-person", calendarEventId: "nora@example.test:lw" });
  });
});

describe("one press", () => {
  test("where nothing needs the press, the call opens and the notes start together", async () => {
    await configure();
    const unmount = mount(createElement(Harness, { event: meeting() }));
    await settle();
    press("join");
    await settle();
    expect(opened).toEqual(["https://meet.google.com/abc-defg-hij"]);
    const live = meetings.getSnapshot().live;
    expect(live?.session.title).toBe("Leadership Weekly");
    expect(live?.session.source).toMatchObject({ kind: "meet", url: "https://meet.google.com/abc-defg-hij" });
    expect(live?.session.attendees.some((a) => a.name === "Zay")).toBe(true);
    unmount();
  });

  test("a browser that needs its share prompt does not spend the press on the call", async () => {
    const kept = new Map<string, string>();
    setCallAudioStorage({
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
      removeItem: (key) => void kept.delete(key),
    });
    // A share has worked in this browser before, so no primer stands in the way.
    noteCallAudioShare(true);
    await configure({ systemAudioNeedsPicker: true });
    const unmount = mount(createElement(Harness, { event: meeting() }));
    await settle();
    press("join");
    await settle();
    expect(opened).toEqual([]);
    expect(meetings.getSnapshot().live?.session.title).toBe("Leadership Weekly");
    unmount();
  });

  test("a meeting with no call link opens nothing", async () => {
    await configure();
    const unmount = mount(createElement(Harness, { event: meeting({ conferenceUrl: undefined }) }));
    await settle();
    press("join");
    await settle();
    expect(opened).toEqual([]);
    expect(meetings.getSnapshot().live?.session.source.kind).toBe("in-person");
    unmount();
  });
});

describe("the running meeting's link to its call", () => {
  const page = async (conferenceUrl: string) => {
    await configure();
    await act(async () => void (await meetings.start(joinStartInput(meeting({ conferenceUrl })))));
    const unmount = mount(createElement(MeetingPage, { meetingId: meetings.getSnapshot().live!.session.id, wide: true, onBack: () => {} } as never));
    await settle();
    return unmount;
  };

  test("offers the call by name, and opens it", async () => {
    const unmount = await page("https://meet.google.com/abc-defg-hij");
    expect(document.body.querySelector('[data-testid="meeting-open-call"]')!.textContent).toBe("Google Meet");
    press("meeting-open-call");
    expect(opened).toEqual(["https://meet.google.com/abc-defg-hij"]);
    unmount();
  });

  test("never offers a link that is not a known call", async () => {
    const unmount = await page("https://meet.google.com.evil.example/x");
    expect(document.body.querySelector('[data-testid="meeting-open-call"]')).toBeNull();
    unmount();
  });
});

describe("the next-up card at the rail's calendar icon", () => {
  /** The right rail, folded unless `open`: the card points at its calendar button. */
  function strip(props: { open?: boolean; showing?: "meetings" | "tex"; onJoin?: ((m: CalendarEvent) => void) | null } = {}) {
    return createElement(AsideStrip, {
      tabs: ["meetings", "tex"],
      showing: props.showing ?? "tex",
      recording: false,
      open: props.open ?? false,
      onUnfold: () => {},
      onJoin: props.onJoin === undefined ? () => {} : props.onJoin,
    });
  }
  const cardOf = () => document.body.querySelector('[data-testid="next-up"]');
  const minutesFromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

  test("names a meeting a minute away, with the join press", async () => {
    await configure();
    setScheduledMeetings({ status: "ready", meetings: [meeting({ startsAt: minutesFromNow(1) })], reconnect: [] });
    const joined: string[] = [];
    const unmount = mount(strip({ onJoin: (m: CalendarEvent) => joined.push(m.id) }));
    expect(document.body.textContent).toContain("Leadership Weekly");
    expect(document.body.textContent).toContain("Starts in 1 min · Google Meet");
    expect(document.body.textContent).toContain("Join and take notes");
    press("next-up-join");
    expect(joined).toEqual(["nora@example.test:lw"]);
    unmount();
  });

  test("says nothing about a meeting four minutes away, outside the two-minute lead", async () => {
    await configure();
    setScheduledMeetings({ status: "ready", meetings: [meeting({ startsAt: minutesFromNow(4) })], reconnect: [] });
    const unmount = mount(strip());
    expect(cardOf()).toBeNull();
    unmount();
  });

  test("still names a meeting nine minutes after it starts, and not eleven", async () => {
    await configure();
    const started = (minutesAgo: number) =>
      meeting({ startsAt: minutesFromNow(-minutesAgo), endsAt: minutesFromNow(60 - minutesAgo) });
    setScheduledMeetings({ status: "ready", meetings: [started(9)], reconnect: [] });
    const unmount = mount(strip());
    expect(cardOf()).not.toBeNull();
    expect(document.body.textContent).toContain("Starting now · Google Meet");
    unmount();
    setScheduledMeetings({ status: "ready", meetings: [started(11)], reconnect: [] });
    const later = mount(strip());
    expect(cardOf()).toBeNull();
    later();
  });

  // Kept until the page is loaded again, so this one has an id of its own.
  test("Not now hides that meeting and no other", async () => {
    await configure();
    setScheduledMeetings({ status: "ready", meetings: [meeting({ id: "nora@example.test:gone", startsAt: minutesFromNow(1) })], reconnect: [] });
    const unmount = mount(strip());
    press("next-up-dismiss");
    expect(cardOf()).toBeNull();
    act(() => {
      setScheduledMeetings({
        status: "ready",
        meetings: [
          meeting({ id: "nora@example.test:gone", startsAt: minutesFromNow(1) }),
          meeting({ id: "nora@example.test:other", title: "Design review", startsAt: minutesFromNow(1), endsAt: minutesFromNow(31) }),
        ],
        reconnect: [],
      });
    });
    expect(document.body.textContent).toContain("Design review");
    expect(document.body.textContent).not.toContain("Leadership Weekly");
    unmount();
  });

  test("a meeting already recording takes the card away", async () => {
    await configure();
    await act(async () => {
      await meetings.start({ title: "Something else" });
    });
    setScheduledMeetings({ status: "ready", meetings: [meeting({ startsAt: minutesFromNow(1) })], reconnect: [] });
    const unmount = mount(strip());
    expect(cardOf()).toBeNull();
    unmount();
  });

  test("the card is down while the panel shows Meetings, whose Today list has Join", async () => {
    await configure();
    setScheduledMeetings({ status: "ready", meetings: [meeting({ startsAt: minutesFromNow(1) })], reconnect: [] });
    const unmount = mount(strip({ open: true, showing: "meetings" }));
    expect(cardOf()).toBeNull();
    unmount();
  });

  test("the calendar icon is lit while the card points at it, and not otherwise", async () => {
    await configure();
    setScheduledMeetings({ status: "ready", meetings: [meeting({ startsAt: minutesFromNow(1) })], reconnect: [] });
    const unmount = mount(strip());
    const lit = getComputedStyle(document.body.querySelector('[data-testid="aside-strip-meetings"]')!).backgroundColor;
    const plain = getComputedStyle(document.body.querySelector('[data-testid="aside-strip-tex"]')!).backgroundColor;
    expect(lit).not.toBe(plain);
    unmount();
    clearScheduledMeetings();
    const dark = mount(strip());
    expect(getComputedStyle(document.body.querySelector('[data-testid="aside-strip-meetings"]')!).backgroundColor).toBe(plain);
    dark();
  });

  test("no join handler means no card", async () => {
    await configure();
    setScheduledMeetings({ status: "ready", meetings: [meeting({ startsAt: minutesFromNow(1) })], reconnect: [] });
    const unmount = mount(strip({ onJoin: null }));
    expect(cardOf()).toBeNull();
    unmount();
  });
});

describe("the Mac app's menu bar is handed the same meetings", () => {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { fakeDesktopBridge } = require("@context/desktop-bridge/fake") as typeof import("@context/desktop-bridge/fake");
  const { setScheduledMeetings, clearScheduledMeetings } =
    require("../features/meetings/scheduled") as typeof import("../features/meetings/scheduled");
  /* eslint-enable @typescript-eslint/no-require-imports */
  const scope = globalThis as { desktop?: unknown };
  afterEach(() => {
    delete scope.desktop;
    clearScheduledMeetings();
  });

  const weekly = {
    id: "work@example.test:evt1",
    title: "Leadership Weekly",
    startsAt: "2026-10-28T16:00:00.000Z",
    endsAt: "2026-10-28T17:00:00.000Z",
    conferenceUrl: "https://meet.google.com/abc-defg-hij",
    attendees: [
      { name: "Me", email: "me@example.test", self: true, via: "calendar" as const },
      { name: "Ruth", email: "ruth@example.test", via: "calendar" as const },
    ],
  };

  test("a Mac app that can take them gets today's meetings, without the person as a guest", () => {
    const fake = fakeDesktopBridge();
    scope.desktop = fake.bridge;
    setScheduledMeetings({ status: "ready", meetings: [weekly], reconnect: [] });
    expect(fake.upcomingPushes).toHaveLength(1);
    expect(fake.upcomingPushes[0]).toEqual({
      meetings: [
        {
          id: weekly.id,
          title: "Leadership Weekly",
          startsAt: weekly.startsAt,
          endsAt: weekly.endsAt,
          conferenceUrl: weekly.conferenceUrl,
          attendees: [{ name: "Ruth", email: "ruth@example.test" }],
        },
      ],
      askBeforeMs: 60_000,
    });
  });

  test("an older Mac app, or a browser, is handed nothing and nothing throws", () => {
    const fake = fakeDesktopBridge({ noCalendar: true });
    scope.desktop = fake.bridge;
    expect(() => setScheduledMeetings({ status: "ready", meetings: [weekly], reconnect: [] })).not.toThrow();
    expect(fake.calls).not.toContain("calendar.setUpcoming");
    delete scope.desktop;
    expect(() => setScheduledMeetings({ status: "ready", meetings: [weekly], reconnect: [] })).not.toThrow();
  });

  test("signing out empties the menu bar too", () => {
    const fake = fakeDesktopBridge();
    scope.desktop = fake.bridge;
    setScheduledMeetings({ status: "ready", meetings: [weekly], reconnect: [] });
    clearScheduledMeetings();
    expect(fake.upcomingPushes.at(-1)?.meetings).toEqual([]);
  });

  test("the menu bar is told when Meetings is turned off or on, and again after signing out nothing new", () => {
    const fake = fakeDesktopBridge();
    scope.desktop = fake.bridge;
    setScheduledMeetings({ status: "ready", meetings: [weekly], reconnect: [] });
    expect(fake.upcomingPushes.at(-1)).not.toHaveProperty("meetingsOff");
    setShellMeetingsOff(true);
    setShellMeetingsOff(true);
    expect(fake.upcomingPushes).toHaveLength(2);
    clearScheduledMeetings();
    expect(fake.upcomingPushes.at(-1)).toEqual({ meetings: [], askBeforeMs: 60_000, meetingsOff: true });
    setShellMeetingsOff(false);
    expect(fake.upcomingPushes.at(-1)?.meetingsOff).toBe(false);
  });
});

describe("a calendar Google did not answer for", () => {
  const OTHER = "other@example.test";

  function aside(onJoin: ((m: CalendarEvent) => void) | null = () => {}) {
    return createElement(MeetingsTab, { onOpenNote: null, onJoin, pastFrom: null, onNewMeeting: null, resume: null } as never);
  }

  test("the unanswered line names the address and says it is trying again", async () => {
    await configure();
    setScheduledMeetings({ status: "ready", meetings: [], reconnect: [], unanswered: [OTHER] });
    const unmount = mount(aside());
    const line = document.body.querySelector('[data-testid="aside-today-unanswered"]');
    expect(line?.textContent).toBe(`Google didn't answer for ${OTHER} just now. Trying again.`);
    unmount();
  });

  test("the unavailable line shows when the last read failed for every calendar", async () => {
    await configure();
    setScheduledMeetings({ status: "ready", meetings: [], reconnect: [], unavailable: true });
    const unmount = mount(aside());
    const line = document.body.querySelector('[data-testid="aside-today-unavailable"]');
    expect(line?.textContent).toBe("Google didn't answer just now. Trying again.");
    expect(document.body.querySelector('[data-testid="aside-no-meeting"]')).toBeNull();
    unmount();
  });

  test("a reconnect line and a meeting from another account render together", async () => {
    await configure();
    setScheduledMeetings({
      status: "ready",
      meetings: [meeting({ id: "work@example.test:ok", title: "Design review", account: OTHER })],
      reconnect: ["lost@example.test"],
      unanswered: [],
    });
    const unmount = mount(aside());
    expect(document.body.querySelector('[data-testid="aside-today-reconnect"]')?.textContent).toContain("Signed out of lost@example.test.");
    expect(document.body.textContent).toContain("Design review");
    unmount();
  });
});

describe("mergeAnswer keeps an account that Google did not answer for", () => {
  const A = "a@example.test";
  const B = "b@example.test";
  const at = (minutes: number) => new Date(Date.UTC(2026, 10, 19, 9, minutes)).toISOString();
  const event = (id: string, account: string, minutes: number) =>
    ({ ...meeting({ id, title: id, startsAt: at(minutes), endsAt: at(minutes + 30), account }), account }) as CalendarEvent;

  test("a meeting from B is kept when B is in unanswered", () => {
    const previous = [event("b:1", B, 0), event("a:1", A, 60)];
    const fresh = [event("a:2", A, 120)];
    const merged = mergeAnswer(previous, { meetings: fresh, unanswered: [B] });
    expect(merged.map((m) => m.id)).toEqual(["b:1", "a:2"]);
  });

  test("a meeting from B is dropped when B answered without it", () => {
    const previous = [event("b:1", B, 0), event("a:1", A, 60)];
    const fresh = [event("a:2", A, 120)];
    const merged = mergeAnswer(previous, { meetings: fresh, unanswered: [] });
    expect(merged.map((m) => m.id)).toEqual(["a:2"]);
  });

  test("a meeting the answer also carries is not doubled, and the answer's copy wins", () => {
    const previous = [event("b:1", B, 0)];
    const fresh = [{ ...event("b:1", B, 0), title: "Fresh title" }];
    const merged = mergeAnswer(previous, { meetings: fresh, unanswered: [B] });
    expect(merged).toHaveLength(1);
    expect(merged[0]?.title).toBe("Fresh title");
  });
});
