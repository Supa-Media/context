/**
 * @jest-environment jsdom
 */

/**
 * Context's part of each rebuilt page (`features/meetings/host/`) with the app's inside it is today's whole page, element
 * for element, and takes what today's takes, so a switch can put one in the other's place (SUPA-543).
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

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
import { MeetingsTab as OldTab } from "../../../features/console/aside/MeetingsTab";
import { MeetingRouteProvider } from "../../../features/console/meetingPage/MeetingRouteContext";
import * as clipboard from "../../../features/design/clipboard";
import { MeetingPage } from "../../../features/meetings/host/MeetingPage";
import { MeetingsListScreen } from "../../../features/meetings/host/MeetingsListScreen";
import { MeetingsTab } from "../../../features/meetings/host/MeetingsTab";
import { MeetingsTable } from "../../../features/meetings/host/MeetingsTable";
import { meetings } from "../../../features/meetings/controller";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { MeetingPage as OldPage } from "../../../features/meetings/page/MeetingPage";
import { MeetingsListScreen as OldList } from "../../../features/meetings/MeetingsListScreen";
import { MeetingsTable as OldTable } from "../../../features/meetings/table/MeetingsTable";
import type { PastWorkspace } from "../../../features/meetings/usePastMeetings";
import { close, draw, server } from "./draw";
import { lines } from "./lines";
import { REDRAWN, said, saidNow } from "./redrawn";
import { CLOUD, device, FROM, ID, listed, NOTE, NOW, planned, record } from "./madeUp";
import { SCREENS, type State } from "./states";

const went = (name: string) => (...args: unknown[]) => void mockWent.push([name, ...args].join(" "));
const PAGES: Record<string, (part: { old: boolean; wide: boolean; state: State }) => ReactElement> = {
  "all meetings": ({ old, wide }) => h(old ? OldTable : MeetingsTable, { wide, from: FROM, onOpenMeeting: went("meeting"), onOpenNote: went("note"), onNewMeeting: went("new"), onClose: went("close") }),
  "the phone's Meetings page": ({ old }) => h(old ? OldList : MeetingsListScreen, { from: FROM }),
  "the Meetings tab": ({ old, state }) =>
    h(MeetingRouteProvider, { value: { openMeeting: went("meeting"), openAll: went("all") } as never },
      h(old ? OldTab : MeetingsTab, { onOpenNote: went("note"), onJoin: went("join"), pastFrom: FROM, onNewMeeting: went("new"), resume: state.name === "one to carry on" ? { path: NOTE, slug: "harbor", onResume: went("resume") } : null })),
  "a meeting": ({ old, wide, state }) => h(old ? OldPage : MeetingPage, { meetingId: state.name === "a bad link" ? "nowhere" : ID, wide, onBack: went("back"), onNote: went("note"), onFolder: went("folder") }),
};
/** What leaves the page or starts something. Sheets, menus and the recorder are the app's, and tested as its own. */
const LEADS = ["meetings-new", "meetings-close", "meetings-back", "meeting-back", "aside-past-all", "meetings-resume", "aside-live-open", "meeting-edit-note", "meeting-record-again", "scheduled-join-a"];
const ROWS = '[data-testid="meetings-row"], [data-testid="meetings-row"] [role="button"], [data-testid^="aside-past-note-"], [data-testid^="aside-meeting-row-"]';

function led(box: HTMLElement): string[] {
  mockWent.length = 0;
  for (const id of LEADS) act(() => box.querySelector<HTMLElement>(`[data-testid="${id}"]`)?.click());
  for (const row of box.querySelectorAll<HTMLElement>(ROWS)) act(() => row.click());
  // Today's page goes to its note by itself; the app's asks Context, which opens it as its own. A workspace is named with or without its @.
  return mockWent.map((each) => each.replace(/^(?:replace|note) (\/console\/\S+).*/, "$1"));
}

/** The two ways the app's pages are known to differ: a box round every meeting's rows, and a way to the note beside what it has not got. */
function asToday(box: HTMLElement): void {
  const all = box.querySelector('[data-testid="meetings-page"] > div > div > div:last-child');
  all?.replaceWith(...all.childNodes);
  box.querySelector('[data-testid="meeting-facts"] + [data-testid="meeting-edit-note"]')?.remove();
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

for (const [name, page] of Object.entries(PAGES)) {
  const screen = SCREENS.find((each) => each.screen === name)!;
  const states = screen.states.filter((state) => state.device.capture !== CLOUD && state.refuses === undefined);
  describe.each(screen.widths)(`${name} on a %s`, (width) => {
    test.each(states.map((state) => [state.name, state] as const))("%s", async (_name, state) => {
      const read = async (old: boolean) => {
        const { box } = await draw({ ...screen, draw: () => page({ old, wide: width === "computer", state }) }, state, width);
        const arrived = [...mockWent];
        if (!old) asToday(box);
        return { page: !REDRAWN.has(name) ? lines([box]) : old ? saidNow(said([box])) : said([box]), arrived, led: led(box) };
      };
      const before = await read(true);
      mockWent.length = 0;
      const after = await read(false);
      expect(after.page).toEqual(before.page);
      expect(after.arrived).toEqual(before.arrived);
      expect(after.led).toEqual(before.led);
    });
  });
}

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
