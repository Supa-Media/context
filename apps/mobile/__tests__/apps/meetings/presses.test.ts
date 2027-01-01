/**
 * @jest-environment jsdom
 */

/**
 * What the app's lists, its tab and its meter do when they are pressed, and told of a change, asked for by name.
 * `everyState.test.ts` holds what each page says (SUPA-543).
 *
 * SABOTAGE, each applied, run and reverted: a row that ignores what is left of its meeting when asked if it changed fails
 * "drawn again"; a filed row opening its recording and not its note fails where it leads; a meter that moves for a call
 * nobody records, and one that moves while paused, each fail their own.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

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

import { act, createElement as h } from "react";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { AllMeetings, MeetingsTab, PhoneMeetings } from "@context/meetings/screens";
import { noteHref } from "../../../features/console/nav";
import { publishRecorderSplit } from "../../../features/recordings";
import { publishRecorderLevel } from "../../../features/recordings/level";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { meetingHref } from "../../../features/meetings/route";
import { meetings } from "../../../features/meetings/controller";
import { hearSound } from "../../../features/meetings/screensHost";
import { close, draw, server } from "./draw";
import { ASKS_TO_SHARE, device, filed, ID, listed, NOTE, NOW, over, planned, record, VOICE_ONLY } from "./madeUp";
import { SCREENS, type State } from "./states";

const nothing = () => {};
const go = {
  onMeeting: (id: string) => void mockWent.push(meetingHref(id)),
  onNote: (note: { workspace: string; path: string }) => void mockWent.push(noteHref(note.workspace, note.path)),
};

const named = (name: string) => SCREENS.find((each) => each.screen === name)!;
const LIST = { ...named("all meetings"), draw: (wide: boolean) => h(AllMeetings, { app: meetingsApp, notes: server.notes ?? null, wide, ...go }) };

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

test.each(["phone", "computer"] as const)("a meeting that changes while the list is up is drawn again, on a %s", async (width) => {
  const steps: [ReturnType<typeof record>, string][] = [
    [record({ state: "recording" }), "Recording"], [over("finalizing"), "Writing the summary…"], [over("failed"), "Not saved yet"],
    [filed(), "Crew meeting"], [filed({ title: "Crew meeting, renamed", attendees: [{ name: "Ife" }] }), "Crew meeting, renamed"],
  ];
  const { box } = await draw(LIST, { name: "", device: device([steps[0]![0]]), says: [] }, width);
  for (const [at, [step, says]] of steps.entries()) {
    act(() => void meetings.set(device([step])));
    expect(box.textContent).toContain(says);
    for (const [, gone] of steps.slice(0, Math.min(at, 3))) expect(box.textContent).not.toContain(gone);
  }
  expect(box.textContent).toContain("Ife");
});

test("a filed meeting's row opens its note, and one with no note yet opens the meeting", async () => {
  const some = LIST.states.find((state) => state.name === "some, filed")!;
  expect(opened([(await draw(LIST, some, "computer")).box])).toEqual([noteHref("harbor", "meetings/Yard call.md"), noteHref("harbor", "meetings/Open day planning.md")]);
  const unfiled = LIST.states.find((state) => state.name === "one being written")!;
  expect(opened([(await draw(LIST, unfiled, "phone")).box])).toEqual([meetingHref(ID)]);
  // Picked back up, it is one row still, and opens the part being recorded.
  const again = LIST.states.find((state) => state.name === "one picked back up, on its note's row")!;
  expect(opened([(await draw(LIST, again, "computer")).box])[0]).toBe(meetingHref("mtg_2222222222222222222"));
});

test("a saved meeting that still owes something opens the page that says what, and one that owes nothing its note", async () => {
  expect(opened([(await pressed({}, device([filed({}, { folderRejected: true })]), [])).box])).toEqual([meetingHref(ID)]);
  expect(opened([(await pressed({}, device([filed()]), [])).box])).toEqual([noteHref("harbor", NOTE)]);
});

test.each(["computer", "phone"] as const)("a paused meeting says so beside its clock where there is room, on a %s", async (width) => {
  const { box } = await draw(named("a meeting"), { name: "paused", device: device([record({ state: "paused" })]), says: [] }, width);
  expect(box.querySelector('[data-testid="meeting-paused"]')?.textContent).toBe(width === "computer" ? "Paused" : undefined);
});

test("a meeting coming up is joined from its button, its row and the rest of today's", async () => {
  const joined: string[] = [];
  const today = ["a", "b", "c", "d"].map((id, at) => planned(id, `Meeting ${id}`, 10 + at));
  const page = () => h(PhoneMeetings, { app: meetingsApp, notes: [], today, onJoin: ({ id }) => void joined.push(id), ...go });
  await draw({ ...named("the phone's Meetings page"), draw: page }, { name: "", device: device(), says: [], press: ["scheduled-join-a", "scheduled-b", "meetings-today-more", "scheduled-d"] }, "phone");
  expect(joined).toEqual(["a", "b", "d"]);
});

test("Show more draws the next fifty", async () => {
  const notes = Array.from({ length: 120 }, (_, at) => listed(`Meeting ${at}`, at + 1));
  const page = () => h(AllMeetings, { app: meetingsApp, notes, wide: true, ...go });
  const { box } = await draw({ ...LIST, draw: page }, { name: "", device: device(), says: [] }, "computer");
  const rows = () => box.querySelectorAll('[data-testid="meetings-row"]').length;
  const more = () => box.querySelector<HTMLElement>('[data-testid="meetings-more"]');
  expect(rows()).toBe(50);
  act(() => more()!.click());
  act(() => more()!.click());
  expect([rows(), more()]).toEqual([120, null]);
});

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
  h(MeetingsTab, {
    app: meetingsApp, notes: [], today: { meetings: [], reconnect: [], unanswered: [], unavailable: false }, beside: false, resume: null,
    hear: hearSound, browser: null, onMacApp: nothing, onReconnect: nothing, onNew: nothing, onJoin: nothing, onAll: nothing, ...go, ...more,
  });
const pressed = (more: object, on: ReturnType<typeof device>, press: string[]) => draw({ ...named("the Meetings tab"), draw: tab(more) }, { name: "", device: on, says: [], press }, "computer");

test.each(["phone", "computer"] as const)("a recording in another tab is said under every meeting on a %s, and only then", async (width) => {
  const elsewhere = (state: State) => draw(LIST, state, width).then(({ box }) => box.querySelector('[data-testid="meetings-elsewhere"]')?.textContent ?? null);
  expect(await elsewhere(LIST.states.find((state) => state.name === "only one recording in another tab")!)).toBe("A meeting is recording in another tabIt is listed here once it ends.");
  expect(await elsewhere(LIST.states.find((state) => state.name === "some, filed")!)).toBeNull();
});

test("a search that finds nothing is let go of in one press, and the list is whole again", async () => {
  const none = LIST.states.find((state) => state.name === "none that match")!;
  const { box } = await draw(LIST, none, "computer");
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
  const held = [record({ state: "paused" })];
  const { words } = await pressed({}, device(held), []);
  act(() => void meetings.set(device(held, { ending: ID })));
  expect(words()).toMatch(/Saving…/);
  expect(words()).toContain("Resume recording");
});
