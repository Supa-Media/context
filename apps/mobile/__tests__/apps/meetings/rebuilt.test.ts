/**
 * @jest-environment jsdom
 */

/**
 * A rebuilt Meetings page draws, says and opens what the page it replaces does, element for element, in every state of
 * `states.ts`. It goes when the old pages go (SUPA-543).
 *
 * SABOTAGE, each applied, run and reverted: a row that ignores what is left of its meeting when asked if it changed fails
 * "drawn again"; a part not joined to the note it goes into, or a workspace kept with its `@`, fails those two rows'
 * states; a filed row opening its recording and not its note fails where it leads; one word's capital fails thirteen.
 * On the tab: a meeting picked back up and still listed as past, a meter that moves for a call nobody records, and one that
 * moves while paused each fail their own.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

let mockServer: { notes?: unknown } = {};
const mockWent: string[] = [];
jest.mock("../../../features/meetings/usePastMeetings", () => ({ usePastMeetings: () => mockServer.notes }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => (require("react") as typeof import("react")).useEffect(effect, [effect]),
  useRouter: () => ({ push: (href: string) => mockWent.push(href), replace: () => {}, back: () => {}, canGoBack: () => true }),
  useLocalSearchParams: () => ({}),
  useGlobalSearchParams: () => ({}),
  usePathname: () => "/",
}));

import { act, createElement as h, useEffect, useRef, type ReactElement } from "react";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { AllMeetings, MeetingPage as RebuiltPage, MeetingsTab as RebuiltTab, NextMeetingCard, NotSavedNotice, PhoneMeetings, RecorderOnNote, RecordingPill, StartMeeting, type StartMeetingKeys } from "@context/meetings/screens";
import { MeetingsTab } from "../../../features/console/aside/MeetingsTab";
import { MeetingRouteProvider } from "../../../features/console/meetingPage/MeetingRouteContext";
import { noteHref } from "../../../features/console/nav";
import { publishRecorderSplit } from "../../../features/recordings";
import { publishRecorderLevel } from "../../../features/recordings/level";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { meetingHref } from "../../../features/meetings/route";
import { meetings } from "../../../features/meetings/controller";
import { computerBrowser, hearSound, hearWords, openMacApp } from "../../../features/meetings/screensHost";
import { ShowsMeeting } from "../../../features/meetings/shownMeeting";
import { MeetingsTable } from "../../../features/meetings/table/MeetingsTable";
import { close, draw, server } from "./draw";
import { lines } from "./lines";
import { REDRAWN, said, saidNow } from "./redrawn";
import { ASKS_TO_SHARE, CLOUD, device, filed, FROM, ID, listed, NOTE, NOW, over, planned, record, VOICE_ONLY } from "./madeUp";
import { SCREENS, type Screen, type State } from "./states";

const nothing = () => {};
const go = {
  onMeeting: (id: string) => void mockWent.push(meetingHref(id)),
  onNote: (note: { workspace: string; path: string }) => void mockWent.push(noteHref(note.workspace, note.path)),
};

interface Pair {
  readonly screen: Screen;
  readonly old: (wide: boolean, state: State) => ReactElement;
  readonly rebuilt: (wide: boolean, state: State) => ReactElement;
  /** The part of the old page the new one draws. The host draws the rest: the scroller, the head and the way out. */
  readonly inside: (box: HTMLElement, wide: boolean) => Element[];
  readonly drawn: (box: HTMLElement) => Element[];
}
const named = (name: string) => SCREENS.find((each) => each.screen === name)!;
const PAIRS: readonly Pair[] = [
  {
    screen: named("all meetings"),
    old: (wide) => h(MeetingsTable, { wide, from: FROM, onOpenMeeting: go.onMeeting, onOpenNote: (href: string) => void mockWent.push(href), onNewMeeting: nothing, onClose: nothing }),
    rebuilt: (wide) => h(AllMeetings, { app: meetingsApp, notes: server.notes ?? null, wide, ...go }),
    inside: (box, wide) => (wide ? [...box.querySelector('[data-testid="meetings-page"]')!.firstElementChild!.firstElementChild!.children].slice(1) : [...box.firstElementChild!.children]),
    drawn: (box) => [...box.firstElementChild!.children],
  },
  {
    screen: named("the phone's Meetings page"),
    old: named("the phone's Meetings page").draw,
    // A start that failed was said on the page; it is a dialog now, as on a computer (`start.test.ts`).
    rebuilt: (_wide, state) => h(PhoneMeetings, { app: meetingsApp, notes: server.notes ?? null, today: state.calendar?.meetings ?? [], onJoin: nothing, ...go }),
    inside: (box) => [...box.querySelector('[data-testid="meetings-back"]')!.parentElement!.parentElement!.children].slice(1),
    drawn: (box) => [...box.children],
  },
  {
    screen: named("the Meetings tab"),
    old: (_wide, { name }) =>
      h(MeetingRouteProvider, { value: { openMeeting: go.onMeeting, openAll: nothing } as never },
        name.endsWith("on its own page") ? h(ShowsMeeting) : null,
        h(MeetingsTab, { onOpenNote: (href) => void mockWent.push(href), onJoin: nothing, pastFrom: FROM, onNewMeeting: nothing, resume: name === "one to carry on" ? { path: NOTE, slug: "harbor", onResume: nothing } : null })),
    rebuilt: (_wide, { name, calendar }) =>
      h(RebuiltTab, {
        app: meetingsApp, notes: server.notes ?? null, today: { meetings: [], reconnect: [], unanswered: [], unavailable: false, ...calendar }, beside: name.endsWith("on its own page"),
        resume: name === "one to carry on" ? { note: { workspace: "harbor", path: NOTE }, onResume: nothing } : null,
        hear: hearSound, browser: computerBrowser(), onMacApp: openMacApp, onReconnect: nothing, onNew: nothing, onJoin: nothing, onAll: nothing, ...go,
      }),
    inside: (box) => [...box.firstElementChild!.children],
    drawn: (box) => [...box.children],
  },
  {
    screen: named("a meeting"),
    old: named("a meeting").draw,
    rebuilt: (wide, { name }) => page(wide, name === "a bad link" ? "nowhere" : ID),
    // The bar's left is the host's: the way back, or the path.
    inside: (box) => barless([...box.firstElementChild!.children]),
    drawn: (box) => barless([...box.children]),
  },
  {
    // The recorder alone: the note under it is the host's, and the way to carry it on is asked of in `onNote.test.ts`.
    screen: named("a meeting's note"),
    old: named("a meeting's note").draw,
    rebuilt: (wide) => h(RecorderOnNote, { app: meetingsApp, note: { workspace: "@harbor", path: NOTE }, wide, hear: hearSound, takesPlace: () => false }),
    // The strip it stands in, over the note's foot, is the host's: `hostedNoteWhole.test.ts`.
    inside: (box) => [...box.firstElementChild!.lastElementChild!.children],
    drawn: (box) => [...box.children].flatMap((each) => [...each.children]),
  },
  {
    screen: named("the recording pill"),
    old: named("the recording pill").draw,
    rebuilt: () => h(RecordingPill, { app: meetingsApp, hear: hearSound, place: "floating", onOpen: ({ id }) => go.onMeeting(id) }),
    // Where it floats is the host's.
    inside: (box) => [...(box.firstElementChild?.children ?? [])],
    drawn: (box) => [...box.children],
  },
  {
    screen: named("the not saved notice"),
    old: named("the not saved notice").draw,
    rebuilt: () => h(NotSavedNotice, { app: meetingsApp, showing: null, onOpen: go.onMeeting }),
    inside: (box) => [...(box.firstElementChild?.children ?? [])],
    drawn: (box) => [...box.children],
  },
  {
    screen: named("the next meeting card"),
    old: named("the next meeting card").draw,
    rebuilt: (_wide, { name }) => h(NextMeetingCard, { app: meetingsApp, today: [name === "started, with no call" ? planned("a", "Leadership weekly", 0, null) : planned("a", "Leadership weekly", 1)], hidden: false, onJoin: nothing, onUp: nothing }),
    inside: (box) => [...box.children],
    drawn: (box) => [...box.children],
  },
  {
    screen: named("starting a meeting"),
    old: named("starting a meeting").draw,
    rebuilt: (_wide, { name }) => h(Pressed, { name }),
    // A dialog is drawn beside the page, not in it.
    inside: (box) => [...document.body.children].filter((each) => each !== box),
    drawn: (box) => [...document.body.children].filter((each) => each !== box),
  },
];
/** New meeting, pressed where each of the questions is the one in the way. */
function Pressed({ name }: { name: string }): ReactElement {
  const keys = useRef<StartMeetingKeys>(null);
  useEffect(() => keys.current!.start(), []);
  const computer = { ready: name === "a computer that is ready", connecting: false, words: null, check: async () => "not-connected" as const, connect: nothing, leave: nothing };
  return h(StartMeeting, {
    ref: keys, app: meetingsApp, hasPlace: name !== "nowhere to keep it", onClaimName: nothing, computer: name.startsWith("a computer") ? computer : null,
    consent: (run) => run(), asksToShare: () => name === "how to share a call's sound", browser: null, onMacApp: nothing, onCall: nothing, onShow: nothing,
  });
}
/** The bar without what the host puts at its left. */
function barless([bar, ...rest]: Element[]): Element[] {
  const own = bar!.cloneNode(true) as Element;
  own.firstElementChild!.remove();
  // A saved meeting that says what its note has not got leads to the note as well, which the old page did not (`page.test.ts`).
  for (const each of rest) each.querySelector('[data-testid="meeting-rejection"] + [data-testid="meeting-edit-note"]')?.remove();
  return [own, ...rest];
}
function page(wide: boolean, id: string, more: object = {}): ReactElement {
  return h(RebuiltPage, {
    app: meetingsApp, id, wide, leading: h("i"), typing: false, onDoneTyping: nothing, hear: hearSound, hearWords, browser: computerBrowser(), onMacApp: openMacApp,
    onGone: nothing, onRecordAgain: nothing, onCopy: async () => true, ...go, ...more,
  });
}

beforeEach(() => {
  mockServer = server;
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  jest.useRealTimers();
});

const ROWS = '[data-testid="meetings-row"], [data-testid="meetings-row"] [role="button"], [data-testid^="aside-past-note-"], [data-testid^="aside-meeting-row-"], [data-testid="aside-live-open"], [data-testid="stranded-bar-open"]';
/** Where each row leads. */
function opened(parts: readonly Element[]): string[] {
  mockWent.length = 0;
  for (const row of parts.flatMap((part) => [...part.querySelectorAll<HTMLElement>(ROWS)])) act(() => row.click());
  return [...mockWent];
}

for (const { screen, old, rebuilt, inside, drawn } of PAIRS) {
  // The question before sound goes to the cloud is asked by whoever starts a meeting, not by the page.
  const states = screen.states.filter((state) => state.device.capture !== CLOUD && state.refuses === undefined);
  describe.each(screen.widths)(`${screen.screen} on a %s`, (width) => {
    test.each(states.map((state) => [state.name, state] as const))("%s", async (_name, state) => {
      const wide = width === "computer";
      const before = await draw({ ...screen, draw: old }, state, width);
      const was = inside(before.box, wide);
      const redrawn = REDRAWN.has(screen.screen);
      const [html, places] = [redrawn ? saidNow(said(was)) : lines(was), opened(was)];
      const press = state.press?.filter((id) => id !== "meetings-record" && id !== "offer");
      const after = await draw({ ...screen, draw: rebuilt }, { ...state, press }, width);
      const now = drawn(after.box);
      expect(redrawn ? said(now) : lines(now)).toEqual(html);
      expect(opened(now)).toEqual(places);
    });
  });
}

test.each(["phone", "computer"] as const)("a meeting that changes while the list is up is drawn again, on a %s", async (width) => {
  const { screen, old, rebuilt, inside, drawn } = PAIRS[0]!;
  const wide = width === "computer";
  const state = (at: number): State => ({ name: "", device: steps[at]!, says: [] });
  const steps = [record({ state: "recording" }), over("finalizing"), over("failed"), filed(), filed({ title: "Crew meeting, renamed", attendees: [{ name: "Ife" }] })].map((each) => device([each]));
  const olds: string[][] = [];
  for (const at of steps.keys()) olds.push(saidNow(said(inside((await draw({ ...screen, draw: old }, state(at), width)).box, wide))));
  const { box } = await draw({ ...screen, draw: rebuilt }, state(0), width);
  for (const [at, step] of steps.entries()) {
    act(() => void meetings.set(step));
    expect(said(drawn(box))).toEqual(olds[at]);
  }
});

test("the rows of the old pages lead somewhere, so the comparison is of something", async () => {
  const { screen, old, inside } = PAIRS[0]!;
  const some = screen.states.find((state) => state.name === "some, filed")!;
  expect(opened(inside((await draw({ ...screen, draw: old }, some, "computer")).box, true))).toHaveLength(2);
});

/** The two pages print alike whether or not a press does anything, so what these do is asked for by name. */
test("a meeting coming up is joined from its button, its row and the rest of today's", async () => {
  const joined: string[] = [];
  const today = ["a", "b", "c", "d"].map((id, at) => planned(id, `Meeting ${id}`, 10 + at));
  const page = () => h(PhoneMeetings, { app: meetingsApp, notes: [], today, onJoin: ({ id }) => void joined.push(id), ...go });
  await draw({ ...PAIRS[1]!.screen, draw: page }, { name: "", device: device(), says: [], press: ["scheduled-join-a", "scheduled-b", "meetings-today-more", "scheduled-d"] }, "phone");
  expect(joined).toEqual(["a", "b", "d"]);
});

test("Show more draws the next fifty", async () => {
  const notes = Array.from({ length: 120 }, (_, at) => listed(`Meeting ${at}`, at + 1));
  const page = () => h(AllMeetings, { app: meetingsApp, notes, wide: true, ...go });
  const { box } = await draw({ ...PAIRS[0]!.screen, draw: page }, { name: "", device: device(), says: [] }, "computer");
  const rows = () => box.querySelectorAll('[data-testid="meetings-row"]').length;
  const more = () => box.querySelector<HTMLElement>('[data-testid="meetings-more"]');
  expect(rows()).toBe(50);
  act(() => more()!.click());
  act(() => more()!.click());
  expect([rows(), more()]).toEqual([120, null]);
});

/** The old tab gave the length of the last part alone; the page of all meetings, and now the tab, give the whole meeting's. */
test("the tab gives a meeting picked back up its whole length", async () => {
  const whole = over("finalizing", {}, { continues: { path: NOTE, meetingId: "mtg_2222222222222222222", offsetMs: 1_080_000, previousEndedAt: null, part: 2 } as never });
  expect((await pressed({}, device([whole]), [])).box.textContent).toContain("36 min");
});

test("in the Mac app the meter moves with what the app hears", async () => {
  const shell = fakeDesktopBridge({ capabilities: { mic: true } });
  const scope = window as unknown as { desktop?: unknown };
  scope.desktop = shell.bridge;
  try {
    const { box } = await pressed({}, device([record({ state: "recording" })]), []);
    const level = (systemAudio: number) => {
      act(() => shell.emitLevel({ mic: 0, systemAudio }));
      return Math.max(...[...box.querySelector('[data-testid="aside-live-level"]')!.children].map((bar) => Number.parseInt((bar as HTMLElement).style.height, 10)));
    };
    const quiet = level(0);
    expect(level(1)).toBeGreaterThan(quiet);
  } finally {
    close();
    delete scope.desktop;
  }
});

test("a browser that can't hear calls leads to the Mac app", async () => {
  const asked: string[] = [];
  await pressed({ browser: { name: null, mac: false }, onMacApp: () => void asked.push("mac app") }, device([record({ state: "recording" })], { capture: VOICE_ONLY }), ["aside-call-audio-warning-mac-app"]);
  expect(asked).toEqual(["mac app"]);
});

/** What the tab does when it is pressed, and what it is told by. */
const tab = (more: object = {}) => () =>
  h(RebuiltTab, {
    app: meetingsApp, notes: [], today: { meetings: [], reconnect: [], unanswered: [], unavailable: false }, beside: false, resume: null,
    hear: hearSound, browser: null, onMacApp: nothing, onReconnect: nothing, onNew: nothing, onJoin: nothing, onAll: nothing, ...go, ...more,
  });
const pressed = (more: object, on: ReturnType<typeof device>, press: string[]) => draw({ ...PAIRS[2]!.screen, draw: tab(more) }, { name: "", device: on, says: [], press }, "computer");

test.each(["phone", "computer"] as const)("a recording in another tab is said under every meeting on a %s, and only then", async (width) => {
  const { screen, rebuilt } = PAIRS[0]!;
  const elsewhere = (state: State) => draw({ ...screen, draw: rebuilt }, state, width).then(({ box }) => box.querySelector('[data-testid="meetings-elsewhere"]')?.textContent ?? null);
  expect(await elsewhere(screen.states.find((state) => state.name === "only one recording in another tab")!)).toBe("A meeting is recording in another tab. It is listed here once it ends.");
  expect(await elsewhere(screen.states.find((state) => state.name === "some, filed")!)).toBeNull();
});

test("a search that finds nothing is let go of in one press, and the list is whole again", async () => {
  const { screen, rebuilt } = PAIRS[0]!;
  const none = screen.states.find((state) => state.name === "none that match")!;
  const { box } = await draw({ ...screen, draw: rebuilt }, none, "computer");
  expect(box.querySelectorAll('[data-testid="meetings-row"]')).toHaveLength(0);
  act(() => box.querySelector<HTMLElement>('[data-testid="meetings-clear"]')!.click());
  expect(box.querySelectorAll('[data-testid="meetings-row"]').length).toBeGreaterThan(0);
  expect(box.querySelector('[data-testid="meetings-clear"]')).toBeNull();
});

test("a calendar signed out leads to Settings, and offers nothing where there is no way there", async () => {
  let went = 0;
  const today = { meetings: [], reconnect: ["ada@example.test"], unanswered: [], unavailable: false };
  await pressed({ today, onReconnect: () => void (went += 1) }, device(), ["aside-today-reconnect-go"]);
  expect(went).toBe(1);
  const { box } = await pressed({ today, onReconnect: null }, device(), []);
  expect(box.textContent).toContain("Signed out of ada@example.test.");
  expect(box.querySelector('[data-testid="aside-today-reconnect-go"]')).toBeNull();
});

test("the tab says a meeting with no note this device can name is not filed yet", async () => {
  const { box } = await pressed({}, device([filed({}, { destination: null })]), []);
  expect(box.textContent).toContain("18 min · Not filed yet");
});

test("the tab's own buttons do what they say", async () => {
  const did: string[] = [];
  const does = (name: string) => () => void did.push(name);
  const today = { meetings: ["a", "b", "c", "d"].map((id, at) => planned(id, id, 10 + at)), reconnect: [], unanswered: [], unavailable: false };
  const past = { notes: [listed("Yard call", 1)], resume: { note: { workspace: "@harbor", path: "meetings/Yard call.md" }, onResume: does("resume") } };
  await pressed({ ...past, today, onNew: does("new"), onAll: does("all"), onJoin: ({ id }: { id: string }) => void did.push(id) }, device(), ["meetings-new", "scheduled-join-a", "aside-today-more", "scheduled-d", "aside-past-all", "meetings-resume"]);
  expect(did).toEqual(["new", "a", "d", "all", "resume"]);
});

test("Pause, Resume, End and Share reach the recorder, and a meeting's name opens it", async () => {
  const did: string[] = [];
  const says = (name: string) => async () => (did.push(name), { ok: true as const });
  const app = { state: meetingsApp.state, actions: { ...meetingsApp.actions, pause: says("pause"), resume: says("resume"), end: says("end"), shareCallAudio: says("share") } };
  mockWent.length = 0;
  const asks = { capture: ASKS_TO_SHARE, callAudioWarning: "Only your voice is being recorded." };
  await pressed({ app }, device([record({ state: "recording" })], asks), ["aside-meeting-pause", "aside-meeting-stop", "aside-call-audio-warning-share", "aside-live-open"]);
  await pressed({ app }, device([record({ state: "paused" })]), ["aside-meeting-pause"]);
  expect(did).toEqual(["pause", "end", "share", "resume"]);
  expect(mockWent).toEqual([meetingHref(ID)]);
});

test("the meter moves with the louder of the voice and the call, and only while it records", async () => {
  const heights = (box: HTMLElement) => [...box.querySelector('[data-testid="aside-live-level"]')!.children].map((bar) => (bar as HTMLElement).style.height);
  const hears = async (on: ReturnType<typeof device>, level: { you: number; call: number }) => {
    const { box } = await pressed({}, on, []);
    act(() => publishRecorderSplit(level));
    return heights(box);
  };
  const recording = device([record({ state: "recording" })]);
  const loud = await hears(recording, { you: 0, call: 1 });
  expect(loud).toEqual(await hears(recording, { you: 1, call: 0 }));
  expect(loud).not.toEqual(await hears(recording, { you: 0, call: 0 }));
  // A call that is not being recorded says nothing about this recording.
  const voiceOnly = device([record({ state: "recording" })], { callAudioWarning: "Only your voice is being recorded." });
  expect(await hears(voiceOnly, { you: 0, call: 1 })).toEqual(await hears(recording, { you: 0, call: 0 }));
  // A phone has one number, the microphone's.
  const phone = await pressed({}, recording, []);
  act(() => publishRecorderLevel(1));
  expect(heights(phone.box)).toEqual(loud);
  expect(new Set(await hears(device([record({ state: "paused" })]), { you: 1, call: 1 }))).toEqual(new Set(["2px"]));
});

test("one ended while it was paused goes on saying so while it is saved", async () => {
  const { screen, old, rebuilt, inside, drawn } = PAIRS[2]!;
  const held = [record({ state: "paused" })];
  const state: State = { name: "", device: device(held), says: [] };
  const pages: string[][] = [];
  for (const [page, parts] of [[old, (box: HTMLElement) => inside(box, true)], [rebuilt, drawn]] as const) {
    const { box } = await draw({ ...screen, draw: page }, state, "computer");
    act(() => void meetings.set(device(held, { ending: ID })));
    pages.push(lines(parts(box)));
  }
  expect(pages[1]).toEqual(pages[0]);
  expect(pages[0]!.join()).toMatch(/Saving….*Resume recording/s);
});
