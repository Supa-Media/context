/**
 * @jest-environment jsdom
 */

/**
 * Context's part of each of Meetings' pages (`features/meetings/host/`): what it asks of the device and the server, and
 * where each press in the app's page leads (SUPA-543). `everyState.test.ts` holds what the pages say.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

let mockServer: { notes?: unknown } = {};
const mockWent: string[] = [];
let mockAsked: { quickAction?: string } = {};
jest.mock("../../../features/meetings/usePastMeetings", () => ({ usePastMeetings: (_from: unknown, within?: number) => mockServer.notes ?? (within === undefined ? mockServer.notes : []) }));
jest.mock("../../../features/meetings/useMeetingWorkspaces", () => ({ useMeetingWorkspaces: () => ({ from: [], others: [], ownId: null, openId: null }) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
let mockFrame: object | null = null;
jest.mock("../../../features/app/AppFrame", () => {
  const real = jest.requireActual<typeof import("../../../features/app/AppFrame")>("../../../features/app/AppFrame");
  return { ...real, useFrame: () => ({ ...real.useFrame(), ...mockFrame }) };
});
const mockRouter = {
  push: (href: string) => mockWent.push(`push ${href}`),
  replace: (href: string) => mockWent.push(`replace ${href}`),
  back: () => mockWent.push("back"),
  canGoBack: () => true,
  setParams: (params: object) => mockWent.push(`params ${JSON.stringify(params)}`),
};
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => (require("react") as typeof import("react")).useEffect(effect, [effect]),
  useRouter: () => mockRouter,
  useLocalSearchParams: () => mockAsked,
  useGlobalSearchParams: () => mockAsked,
  usePathname: () => "/",
}));

import { act, createElement as h, useState, type ReactElement } from "react";
import { MeetingRouteProvider } from "../../../features/console/meetingPage/MeetingRouteContext";
import { noteHref } from "../../../features/console/nav";
import * as clipboard from "../../../features/design/clipboard";
import { MeetingPage } from "../../../features/meetings/host/MeetingPage";
import { MeetingsListScreen } from "../../../features/meetings/host/MeetingsListScreen";
import { MeetingsTab } from "../../../features/meetings/host/MeetingsTab";
import { MeetingsTable } from "../../../features/meetings/host/MeetingsTable";
import { meetings } from "../../../features/meetings/controller";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import type { PastWorkspace } from "../../../features/meetings/usePastMeetings";
import { close, draw, server } from "./draw";
import { CLOUD, device, filed, FROM, ID, listed, NOTE, NOW, planned, record } from "./madeUp";
import { SCREENS, type State } from "./states";

const went = (name: string) => (...args: unknown[]) => void mockWent.push([name, ...args].join(" "));
const PAGES: Record<string, (part: { wide: boolean; state: State }) => ReactElement> = {
  "all meetings": ({ wide }) => h(MeetingsTable, { wide, from: FROM, onOpenMeeting: went("meeting"), onOpenNote: went("note"), onNewMeeting: went("new"), onClose: went("close") }),
  "the phone's Meetings page": () => h(MeetingsListScreen, { from: FROM }),
  "the Meetings tab": ({ state }) =>
    h(MeetingRouteProvider, { value: { openMeeting: went("meeting"), openAll: went("all") } as never },
      h(MeetingsTab, { onOpenNote: went("note"), onJoin: went("join"), pastFrom: FROM, onNewMeeting: went("new"), resume: state.name === "one to carry on" ? { path: NOTE, slug: "harbor", onResume: went("resume") } : null })),
  "a meeting": ({ wide, state }) => h(MeetingPage, { meetingId: state.name === "a bad link" ? "nowhere" : ID, wide, onBack: went("back"), onNote: went("note"), onFolder: went("folder") }),
};
/** What leaves the page or starts something. Sheets, menus and the recorder are the app's, and tested as its own. */
const LEADS = ["meetings-new", "meetings-close", "meetings-back", "meeting-back", "aside-past-all", "meetings-resume", "aside-live-open", "meeting-edit-note", "meeting-record-again", "scheduled-join-a"];
const ROWS = '[data-testid="meetings-row"], [data-testid="meetings-row"] [role="button"], [data-testid^="aside-past-note-"], [data-testid^="aside-meeting-row-"]';

function led(box: HTMLElement): string[] {
  mockWent.length = 0;
  for (const id of LEADS) act(() => box.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.click());
  for (const row of box.querySelectorAll<HTMLElement>(ROWS)) act(() => row.click());
  return [...mockWent];
}

beforeEach(() => {
  mockServer = server;
  mockAsked = {};
  mockFrame = null;
  mockWent.length = 0;
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  jest.useRealTimers();
});

const CREW = `${noteHref("harbor", NOTE)}`;
const YARD = noteHref("harbor", "meetings/Yard call.md");
const OPEN_DAY = noteHref("harbor", "meetings/Open day planning.md");
test.each<[page: string, on: "phone" | "computer", state: string, leads: string[]]>([
  ["all meetings", "computer", "some, filed", ["new", "close", `note ${YARD}`, `note ${OPEN_DAY}`]],
  ["all meetings", "phone", "some, filed", [`note ${YARD}`, `note ${OPEN_DAY}`]],
  ["all meetings", "computer", "one recording", ["close", `meeting ${ID}`, `note ${YARD}`, `note ${OPEN_DAY}`]],
  ["all meetings", "computer", "one filed here and listed by the server", ["new", "close", `note ${CREW}`]],
  ["all meetings", "phone", "one filed nowhere this device can name", [`meeting ${ID}`]],
  ["the phone's Meetings page", "phone", "a day of meetings", ["back", `push ${YARD}`, `push ${OPEN_DAY}`]],
  ["the phone's Meetings page", "phone", "one recording", ["back", `push /meetings/${ID}`]],
  ["the Meetings tab", "computer", "a day of meetings", ["new", "all", "join", `note ${YARD}`, `note ${OPEN_DAY}`]],
  ["the Meetings tab", "computer", "one to carry on", ["new", "all", "resume", `note ${CREW}`]],
  ["the Meetings tab", "computer", "one not filed", ["new", "all", `meeting ${ID}`]],
  ["the Meetings tab", "computer", "recording", [`meeting ${ID}`]],
  ["the Meetings tab", "computer", "recording into its note", ["all", `note ${CREW}`, `note ${YARD}`, `note ${OPEN_DAY}`]],
  ["a meeting", "phone", "recording", ["back"]],
  ["a meeting", "phone", "nothing in it", ["back", "push /meetings?quickAction=meeting"]],
  ["a meeting", "phone", "saved somewhere else", ["back", `note ${CREW}`]],
  ["a meeting", "computer", "another copy here", [`note ${CREW}`]],
])("what %s on a %s leads to: %s", async (name, width, which, leads) => {
  const screen = SCREENS.find((each) => each.screen === name)!;
  const state = screen.states.find((each) => each.name === which)!;
  const { box } = await draw({ ...screen, draw: () => PAGES[name]!({ wide: width === "computer", state }) }, state, width);
  // Nothing is opened until it is pressed.
  expect(mockWent).toEqual([]);
  expect(led(box).map((each) => (/^(?:note|push|meeting) /.test(each) ? each.split(" ").slice(0, 2).join(" ") : each.split(" ")[0]))).toEqual(leads);
});

test("a meeting whose note is written opens it in the page's place, by itself", async () => {
  const meeting = SCREENS.find((each) => each.screen === "a meeting")!;
  const state = none({ device: device([filed()]) });
  await draw({ ...meeting, draw: () => PAGES["a meeting"]!({ wide: true, state }) }, state, "computer");
  expect(mockWent.map((each) => each.split(" ").slice(0, 2).join(" "))).toEqual([`note ${CREW}`]);
});

const none = (more: Partial<State> = {}): State => ({ name: "", device: device(), says: [], ...more });
const phone = () => h(MeetingsListScreen, { from: null });
const screenOf = (page: () => ReactElement) => ({ ...SCREENS[0]!, draw: page });

test("the widget's press starts one meeting, and shows the one already running", async () => {
  const begun = jest.spyOn(meetingsApp.actions, "start").mockResolvedValue({ ok: true, id: ID });
  try {
    mockAsked = { quickAction: "meeting" };
    await draw(screenOf(phone), none({ device: device([], { status: "loading" }) }), "phone");
    expect([begun.mock.calls.length, mockWent]).toEqual([0, []]);
    await act(async () => void meetings.set(device()));
    await act(async () => void meetings.set(device([], { offline: true })));
    expect(begun).toHaveBeenCalledTimes(1);
    expect(mockWent).toEqual(["replace /meetings", `push /meetings/${ID}`]);
    mockWent.length = 0;
    await draw(screenOf(phone), none({ device: device([record({ state: "recording" })]) }), "phone");
    expect(begun).toHaveBeenCalledTimes(1);
    expect(mockWent).toEqual([`replace /meetings/${ID}`]);
  } finally {
    begun.mockRestore();
  }
});

test("on a phone, sound that would go to the cloud is asked about before a meeting starts, and joining records the meeting pressed", async () => {
  const begun = jest.spyOn(meetingsApp.actions, "start").mockResolvedValue({ ok: true, id: ID });
  try {
    await draw(screenOf(phone), none({ device: device([], { capture: CLOUD }), press: ["meetings-record"] }), "phone");
    expect(begun).not.toHaveBeenCalled();
    expect(document.body.textContent).toMatch(/Not now/);
    await draw(screenOf(phone), none({ calendar: { meetings: [planned("a", "Leadership weekly", 5, null)] }, press: ["scheduled-join-a"] }), "phone");
    expect(begun.mock.calls.map(([input]) => input?.title)).toEqual(["Leadership weekly"]);
    expect(mockWent).toEqual([`push /meetings/${ID}`]);
  } finally {
    begun.mockRestore();
  }
});

const DOES = ["new", "join", "all", "resume", "note"];
test("a panel lying over the page goes as it opens something there, and one beside the page stays", async () => {
  const closed = jest.fn();
  const past = { path: NOTE, slug: "harbor", onResume: went("resume") };
  const tab = () => h(MeetingRouteProvider, { value: { openMeeting: went("meeting"), openAll: went("all") } as never }, h(MeetingsTab, { onOpenNote: went("note"), onNewMeeting: () => went("new")(), onJoin: () => went("join")(), pastFrom: FROM, resume: past }));
  const press = ["meetings-new", "scheduled-join-a", "aside-past-all", "meetings-resume", `aside-past-note-${NOTE}`];
  const state = none({ calendar: { meetings: [planned("a", "Leadership weekly", 5, null)] }, notes: [listed("Crew meeting", 1, { path: NOTE })], press });
  for (const aside of ["overlay", "docked"]) {
    mockFrame = { regions: { aside }, closeOverlays: closed };
    await draw(screenOf(tab), state, "computer");
    expect(closed).toHaveBeenCalledTimes(press.length);
  }
  expect(mockWent.map((each) => each.split(" ")[0])).toEqual([...DOES, ...DOES]);
});

test("a calendar signed out opens Settings over the page, and a visitor is not sent there", async () => {
  const signedOut = none({ calendar: { reconnect: ["ada@example.test"] } });
  for (const pastFrom of [FROM, null]) {
    const { box } = await draw(screenOf(() => h(MeetingsTab, { onOpenNote: null, onNewMeeting: null, onJoin: null, pastFrom })), signedOut, "computer");
    expect(box.textContent).toContain("Signed out of ada@example.test.");
    act(() => box.querySelector<HTMLElement>('[data-testid="aside-today-reconnect-go"]')?.click());
  }
  expect(mockWent).toEqual(['params {"settings":"integrations"}']);
});

test("a meeting this device holds is shown, whatever its id looks like", async () => {
  const { box } = await draw(screenOf(() => h(MeetingPage, { meetingId: "odd", onBack: () => {}, onNote: () => {} })), none({ device: device([record({ state: "recording", id: "odd" })]) }), "phone");
  expect(box.textContent).not.toContain("That link");
  expect(box.querySelector('[data-testid="live-meeting"]')).not.toBeNull();
});

test("a question asked before the workspaces are known is still there once they are, on a phone and in the tab", async () => {
  let known!: () => void;
  const Later = ({ page }: { page: (from: typeof FROM | null) => ReactElement }) => {
    const [from, setFrom] = useState<typeof FROM | null>(null);
    known = () => setFrom(FROM);
    return page(from);
  };
  await draw(screenOf(() => h(Later, { page: (from) => h(MeetingsListScreen, { from }) })), none({ device: device([], { capture: CLOUD }), press: ["meetings-record"] }), "phone");
  await act(async () => known());
  expect(document.body.textContent).toMatch(/Not now/);

  const { box } = await draw(screenOf(() => h(Later, { page: (from) => h(MeetingsTab, { onOpenNote: null, onNewMeeting: () => {}, pastFrom: from }) })), none(), "computer");
  const button = box.querySelector('[data-testid="meetings-new"]');
  await act(async () => known());
  expect(box.querySelector('[data-testid="meetings-new"]')).toBe(button);
});

test("meetings on the server are waited for, then listed, and a change of workspaces is followed", async () => {
  let again!: (from: readonly PastWorkspace[]) => void;
  const Page = () => {
    const [from, setFrom] = useState<readonly PastWorkspace[]>(FROM);
    again = setFrom;
    return h(MeetingsTable, { wide: true, from, onOpenMeeting: () => {}, onOpenNote: () => {} });
  };
  const { box, words } = await draw(screenOf(() => h(Page)), none({ notes: null }), "computer");
  expect(words()).toContain("Loading your meetings");
  mockServer = { notes: [listed("Yard call", 1)] };
  await act(async () => again([...FROM]));
  expect(box.textContent).toContain("Yard call");
  await act(async () => again([]));
  expect(box.textContent).toContain("No meetings yet");
});

test("a meeting's page copies the note it will have, and goes back once it is discarded", async () => {
  const copied = jest.spyOn(clipboard, "writeClipboard").mockResolvedValue(true);
  const gone = jest.spyOn(meetingsApp.actions, "discard").mockImplementation(async () => (meetings.set(device()), { ok: true }));
  try {
    const { box } = await draw(screenOf(() => h(MeetingPage, { meetingId: ID, onBack: went("back"), onNote: () => {} })), none({ device: device([record({ state: "recording" })]), press: ["meeting-actions", "meeting-copy"] }), "phone");
    expect(copied.mock.calls[0]![0]).toContain("# Crew meeting");
    expect(box.textContent).toContain("on your clipboard");
    for (const id of ["meeting-actions", "meeting-discard", "meeting-discard-yes"]) await act(async () => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
    expect(mockWent).toEqual(["back"]);
  } finally {
    copied.mockRestore();
    gone.mockRestore();
  }
});
