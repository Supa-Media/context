/**
 * @jest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, useState, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { asideFallback, visibleAsideTabs } from "../features/console/aside/tabs";
import { meetingsOnIn, useMeetingsSwitch } from "../features/console/plugins/meetingsOn";
import { SettingsPane } from "../features/console/panes/SettingsPane";
import type { ConsoleData } from "../features/console/types";
import { meetings } from "../features/meetings/controller";
import { MeetingPage } from "../features/meetings/host/MeetingPage";
import { useOwnSwitchAgain } from "../features/meetings/useOwnSwitchAgain";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { BrowseScreen } from "../features/console/BrowseScreen";
import { useDemoConsoleData } from "../features/console/useDemoConsoleData";
import { forgetMeetingsOff, sayMeetingsOff, useMeetingsOff, type SwitchedOff } from "../features/meetings/switchedOff";
import { forgetWorkspace, sweep } from "../features/offline/cache";
import { memoryStore, type KeyValueStore } from "../features/offline/memory";
import { device, record } from "./apps/meetings/madeUp";
import { VoiceSheet } from "../features/voice/VoiceSheet";

/**
 * Meetings' switch as the app hears it: what this device remembers of it, and the parts that go or stay with it. The
 * console and a recording that is running are `consoleChrome/meetingsOff.test.ts`.
 *
 * Sabotage, confirmed: the widget's Record not waiting for what the device knows, a sign-out that keeps the last
 * person's switches, an unreadable device read as off, and the settings page without the consent.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockDevice: KeyValueStore = memoryStore();
jest.mock("../features/offline/store", () => ({ openStore: () => mockDevice }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

let mockQuery: Record<string, string> = {};
let mockPlaces: { from: { id: string }[]; ownId: string | null; openId: string | null } | null = null;
/** The person's own workspace, asked again: its switch, no answer yet, or a server that can't be reached. */
let mockOwn: boolean | "nothing yet" | "unreachable" = "unreachable";
let mockAnswer: ((on: boolean) => void) | null = null;
const mockAsked: string[] = [];
const mockList = async ({ workspaceId }: { workspaceId: string }) => {
  mockAsked.push(workspaceId);
  if (mockOwn === "unreachable") throw new Error("no network");
  const enabled = mockOwn === "nothing yet" ? await new Promise<boolean>((resolve) => void (mockAnswer = resolve)) : mockOwn;
  return { plugins: [{ id: "context-app-meetings", enabled }], settingsError: null, canManage: true };
};
jest.mock("convex/react", () => ({ ...jest.requireActual<object>("convex/react"), useAction: () => mockList }));
const shownAt: string[] = [];
jest.mock("expo-router", () => ({
  useRouter: () => ({ push: () => {}, replace: () => {}, setParams: () => {} }),
  usePathname: () => "/meetings",
  useFocusEffect: () => {},
  useLocalSearchParams: () => mockQuery,
  useGlobalSearchParams: () => ({}),
  Redirect: ({ href }: { href: string }) => {
    shownAt.push(href);
    return null;
  },
}));
jest.mock("../features/meetings/MeetingViewsEntry", () => ({
  MeetingsListScreen: () => {
    shownAt.push("the list");
    return null;
  },
}));
jest.mock("../features/meetings/useMeetingWorkspaces", () => ({ useMeetingWorkspaces: () => mockPlaces }));
jest.mock("../features/console/settings/panels/CloudTranscriptionSettings", () => ({ CloudTranscriptionSettings: () => "AI transcripts" }));
jest.mock("../features/console/settings/panels/DictationSettings", () => ({ DictationSettings: () => "Dictation" }));

/** Which workspace the open note's summary is asked of; the screen is drawn no further. */
const mockSummaryOf: unknown[] = [];
jest.mock("../features/meetings/useMeetingSummary", () => ({
  useMeetingSummary: ({ workspaceId }: { workspaceId: unknown }) => {
    mockSummaryOf.push(workspaceId);
    throw new Error("only what it asks for");
  },
}));

const roots: (() => void)[] = [];
function mount(element: ReactElement): HTMLElement {
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  roots.push(() => act(() => root.unmount()));
  act(() => root.render(element));
  return container;
}
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));

/** What a fresh start of the app reads from this device. */
async function restarted(): Promise<SwitchedOff> {
  act(forgetMeetingsOff);
  let heard: SwitchedOff | null = null;
  mount(createElement(function Heard() {
    heard = useMeetingsOff();
    return null;
  }));
  await settle();
  return heard!;
}

beforeEach(() => {
  mockDevice = memoryStore();
  mockQuery = {};
  mockPlaces = null;
  mockOwn = "unreachable";
  mockAnswer = null;
  mockAsked.length = 0;
  shownAt.length = 0;
  Object.defineProperty(document.documentElement, "clientWidth", { value: 390, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 900, configurable: true });
  window.dispatchEvent(new Event("resize"));
});
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  forgetMeetingsOff();
  document.body.replaceChildren();
});

describe("what this device remembers", () => {
  test("nothing, for somebody who never chose", async () => {
    expect(await restarted()).toEqual({ read: true, in: new Set(), own: false });
  });

  test("a workspace turned off, and one's own, across a restart; on again is forgotten", async () => {
    sayMeetingsOff("shared", "shared");
    await settle();
    expect(await restarted()).toEqual({ read: true, in: new Set(["shared"]), own: false });
    sayMeetingsOff("mine", "own");
    await settle();
    expect(await restarted()).toEqual({ read: true, in: new Set(["shared", "mine"]), own: true });
    sayMeetingsOff("shared", null);
    sayMeetingsOff("mine", null);
    await settle();
    expect((await restarted()).in).toEqual(new Set());
    expect(await mockDevice.keys()).toEqual([]);
  });

  test("on, said before the device was read, still takes the kept answer away", async () => {
    sayMeetingsOff("mine", "own");
    await settle();
    act(forgetMeetingsOff);
    sayMeetingsOff("mine", null);
    await settle();
    expect(await mockDevice.keys()).toEqual([]);
    expect((await restarted()).own).toBe(false);
  });

  test("it has no age, and goes with its workspace", async () => {
    sayMeetingsOff("mine", "own");
    await settle();
    await sweep(mockDevice, { now: Date.now() + 10 * 365 * 24 * 3600_000 });
    expect((await restarted()).own).toBe(true);
    await forgetWorkspace(mockDevice, "mine");
    expect((await restarted()).own).toBe(false);
  });

  test("a device that can't be read leaves Meetings on", async () => {
    mockDevice = { ...memoryStore(), keys: async () => { throw new Error("no storage"); } };
    expect(await restarted()).toEqual({ read: true, in: new Set(), own: false });
  });
});

const nothingOff: SwitchedOff = { read: true, in: new Set(), own: false };
const ownOff: SwitchedOff = { read: true, in: new Set(["mine"]), own: true };
const at = (id: string | null, contextPlugins: unknown) => ({
  demo: false, selectedContextId: id, contextPlugins,
  contexts: [{ id: "mine", slug: "ada", kind: "personal", role: "owner" }, { id: "team", slug: "acme", kind: "shared", role: "member" }],
}) as unknown as ConsoleData;
const said = (enabled: boolean) => ({ state: "ready", settingsError: null, plugins: [{ id: "context-app-meetings", enabled }] });

test.each([
  ["never chose", "mine", { state: "ready", settingsError: null, plugins: [] }, nothingOff, true],
  ["on", "mine", said(true), nothingOff, true],
  ["off", "mine", said(false), nothingOff, false],
  ["just turned on, and the device not told yet", "mine", said(true), ownOff, true],
  ["loading, and off when last heard", "mine", { state: "loading" }, ownOff, false],
  ["loading, and never heard of", "team", { state: "loading" }, nothingOff, true],
  ["couldn't be read", "team", { state: "failed", reason: "" }, nothingOff, true],
  ["couldn't be read, and off when last heard", "team", { state: "failed", reason: "" }, { read: true, in: new Set(["team"]), own: false }, false],
  ["on in the team's, off in one's own, where it would be filed", "team", said(true), ownOff, false],
  ["off in the team's only", "team", said(false), nothingOff, false],
  ["no workspace open", null, { state: "loading" }, nothingOff, true],
])("offered or not: %s", (_name, id, plugins, off, on) => {
  expect(meetingsOnIn(at(id, plugins), off)).toBe(on);
});

test("a console still drawn after a sign-out tells the next person nothing", async () => {
  let answer: (plugins: unknown) => void = () => {};
  mount(createElement(function Console() {
    const [plugins, set] = useState<unknown>({ state: "loading" });
    answer = set;
    useMeetingsSwitch(at("mine", plugins));
    return null;
  }));
  act(forgetMeetingsOff);
  act(() => answer(said(false)));
  await settle();
  expect(await mockDevice.keys()).toEqual([]);
  expect((await restarted()).own).toBe(false);
});

describe("one's own workspace, asked again from a shared one", () => {
  const kept = async () => {
    sayMeetingsOff("mine", "own");
    await settle();
    let state: SwitchedOff | null = null;
    mount(createElement(function App() {
      useOwnSwitchAgain("mine");
      state = useMeetingsOff();
      return null;
    }));
    await settle();
    return () => state!.own;
  };

  test("turned on again on another device, it is on here too, at the start or when the app is opened again", async () => {
    mockOwn = true;
    expect((await kept())()).toBe(false);
    act(forgetMeetingsOff);
    mockOwn = false;
    const own = await kept();
    expect(own()).toBe(true);
    mockOwn = true;
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    expect(own()).toBe(false);
  });

  test("a server that can't be reached changes nothing, and nobody who never turned it off is asked about", async () => {
    expect((await kept())()).toBe(true);
    act(() => sayMeetingsOff("mine", null));
    mockAsked.length = 0;
    mount(createElement(function App() { useOwnSwitchAgain("mine"); return null; }));
    await settle();
    expect(mockAsked).toEqual([]);
  });

  test("an answer asked for before somebody turned it on, or signed out, is dropped", async () => {
    mockOwn = "nothing yet";
    const own = await kept();
    act(() => sayMeetingsOff("mine", null));
    mockAnswer!(false);
    await settle();
    expect(own()).toBe(false);
    act(() => sayMeetingsOff("mine", "own"));
    await settle();
    act(forgetMeetingsOff);
    mockAnswer!(false);
    await settle();
    expect(own()).toBe(false);
  });
});

// Sabotage: tell it without `heard`, or ask only what is remembered off → fails.
test("a desktop app is told the switch its person's workspace answers, never a guess, and signing out tells it nothing", async () => {
  const scope = globalThis as { desktop?: unknown };
  const fake = fakeDesktopBridge();
  scope.desktop = fake.bridge;
  const told = () => fake.upcomingPushes.flatMap((push) => (push.meetingsOff === undefined ? [] : [push.meetingsOff]));
  let sign: (id: string | null) => void = () => {};
  mount(createElement(function App() {
    const [id, set] = useState<string | null>("mine");
    sign = set;
    useOwnSwitchAgain(id, { shell: true });
    return null;
  }));
  await settle();
  expect(told()).toEqual([]);
  mockOwn = false;
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  await settle();
  expect(told().at(-1)).toBe(true);
  // Signed out and in again, this device remembers nothing, and the workspace can't be asked.
  const before = told().length;
  mockOwn = "unreachable";
  act(() => { sign(null); forgetMeetingsOff(); });
  await settle();
  act(() => sign("mine"));
  // The console opens, which reads the device again.
  mount(createElement(function Console() { useMeetingsOff(); return null; }));
  await settle();
  expect(told().slice(before)).not.toContain(false);
  mockOwn = true;
  act(() => void document.dispatchEvent(new Event("visibilitychange")));
  await settle();
  expect(told().at(-1)).toBe(false);
  act(() => sayMeetingsOff("mine", "own"));
  await settle();
  expect(told().at(-1)).toBe(true);
  delete scope.desktop;
});

// Sabotage: apply an answer whatever changed since it was asked → fails.
test("in a desktop app too, what somebody turns on or off here wins over an older answer", async () => {
  const scope = globalThis as { desktop?: unknown };
  const fake = fakeDesktopBridge();
  scope.desktop = fake.bridge;
  try {
    for (const off of [true, false]) {
      let own: boolean | null = null;
      act(() => sayMeetingsOff("mine", off ? null : "own"));
      mockOwn = "nothing yet";
      mount(createElement(function App() {
        useOwnSwitchAgain("mine", { shell: true });
        own = useMeetingsOff().own;
        return null;
      }));
      await settle();
      act(() => sayMeetingsOff("mine", off ? "own" : null));
      mockAnswer!(off);
      await settle();
      expect([own, fake.upcomingPushes.at(-1)?.meetingsOff]).toEqual([off, off]);
    }
  } finally {
    delete scope.desktop;
  }
});

test("turned on here after an ask that failed, the desktop app hears it; elsewhere nobody is asked", async () => {
  const scope = globalThis as { desktop?: unknown };
  const fake = fakeDesktopBridge();
  const App = () => (useOwnSwitchAgain("mine", { shell: true }), null);
  mount(createElement(App));
  await settle();
  expect(mockAsked).toEqual([]);
  scope.desktop = fake.bridge;
  try {
    sayMeetingsOff("mine", "own");
    mount(createElement(App));
    await settle();
    act(() => sayMeetingsOff("mine", null));
    await settle();
    expect(fake.upcomingPushes.at(-1)?.meetingsOff).toBe(false);
  } finally {
    delete scope.desktop;
  }
});

test("without the Meetings tab the panel shows the first it has, and none where it has none", () => {
  expect(visibleAsideTabs({ meetings: false })).not.toContain("meetings");
  expect(visibleAsideTabs({})).toContain("meetings");
  const tabs = visibleAsideTabs({ meetings: false, tex: true });
  expect(tabs).toContain(asideFallback(tabs));
  expect(asideFallback([])).toBeNull();
});

describe("a phone's /meetings", () => {
  const { default: Route } = jest.requireActual<{ default: () => null }>("../app/(app)/meetings/index");
  const open = async () => {
    mount(createElement(Route));
    const first = [...shownAt];
    await settle();
    return { first, last: shownAt.at(-1) };
  };

  test("is the list for somebody who never chose, at once", async () => {
    expect(await open()).toEqual({ first: ["the list"], last: "the list" });
  });

  test.each(["own", "shared"] as const)("is Notes with it off in the person's %s workspace, and the widget starts no recording", async (kind) => {
    sayMeetingsOff("w", kind);
    await settle();
    act(forgetMeetingsOff);
    mockQuery = { quickAction: "meeting" };
    mockOwn = false;
    mockPlaces = { from: [{ id: "mine" }], ownId: kind === "own" ? "w" : "mine", openId: "w" };
    expect(await open()).toEqual({ first: [], last: "/console" });
    expect(shownAt).not.toContain("the list");
  });

  /** A phone whose device holds this, opened from the widget. */
  const pressed = async (id: string, kind: "own" | "shared") => {
    sayMeetingsOff(id, kind);
    await settle();
    act(forgetMeetingsOff);
    shownAt.length = 0;
    mockQuery = { quickAction: "meeting" };
    let draw = () => {};
    mount(createElement(function Page() {
      const [, set] = useState(0);
      draw = () => act(() => set((n) => n + 1));
      return createElement(Route);
    }));
    await settle();
    return draw;
  };

  test("the widget records at the first press once it was turned on again on another device", async () => {
    mockOwn = true;
    mockPlaces = { from: [], ownId: "mine", openId: "team" };
    await pressed("mine", "own");
    expect(shownAt).not.toContain("/console");
    expect(shownAt.at(-1)).toBe("the list");
  });

  test("off only in a workspace that isn't open, it records", async () => {
    mockPlaces = { from: [{ id: "older" }, { id: "mine" }], ownId: "mine", openId: "mine" };
    await pressed("older", "shared");
    expect(shownAt.at(-1)).toBe("the list");
  });

  test("it waits for which workspace is open, a few seconds at most, and is never taken away once it began", async () => {
    const redraw = await pressed("team", "shared");
    expect(shownAt).toEqual([]);
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 4_100))));
    expect(shownAt.at(-1)).toBe("the list");
    mockPlaces = { from: [{ id: "team" }], ownId: "mine", openId: "team" };
    redraw();
    expect(shownAt).not.toContain("/console");
    // The list takes `quickAction` off the address as it starts, which mounts the page again.
    mockQuery = {};
    shownAt.length = 0;
    mount(createElement(Route));
    await settle();
    expect(new Set(shownAt)).toEqual(new Set(["the list"]));
  });

  test("the widget still records on a phone that never chose", async () => {
    mockQuery = { quickAction: "meeting" };
    expect((await open()).last).toBe("the list");
  });
});

test("a meeting's note is summed up by itself only with Meetings on", () => {
  let demo: ConsoleData | null = null;
  mount(createElement(function Demo() {
    demo = useDemoConsoleData();
    return null;
  }));
  const asked = (enabled: boolean) => {
    mockSummaryOf.length = 0;
    const data = { ...demo!, demo: false, visitor: undefined, contextPlugins: said(enabled) } as unknown as ConsoleData;
    const root = createRoot(document.createElement("div"), { onUncaughtError: () => {} });
    expect(() => act(() => root.render(createElement(BrowseScreen, { data, slug: null } as never)))).toThrow("only what it asks for");
    return mockSummaryOf[0];
  };
  expect(asked(true)).toBe(demo!.selectedContextId);
  expect(asked(false)).toBeNull();
});

describe("what stays in reach", () => {
  test("a meeting that held nothing offers Record again only with Meetings on", () => {
    const page = () => mount(createElement(MeetingPage, { meetingId: "mtg_7k2m9p4q8r3s6t1v5wxy", wide: true, onBack: () => {} } as never));
    act(() => meetings.set(device([record({ state: "empty", notes: "", transcript: [] })])));
    expect(page().querySelector('[data-testid="meeting-record-again"]')).not.toBeNull();
    const hidden = () => {
      const off = page();
      expect(off.querySelector('[data-testid="meeting-landing"]')).not.toBeNull();
      expect(off.querySelector('[data-testid="meeting-record-again"]')).toBeNull();
    };
    sayMeetingsOff("mine", "own");
    hidden();
    // On a phone the page is outside the console, which last had a workspace open that has it off.
    act(() => sayMeetingsOff("mine", null));
    mount(createElement(function Console() { useMeetingsSwitch(at("team", said(false))); return null; }));
    hidden();
  });

  test("the voice sheet offers dictation without a meeting", () => {
    const sheet = (onRecordMeeting: (() => void) | null) =>
      mount(createElement(VoiceSheet, { audience: null, refusal: "Open a note to dictate into it.", notePath: null, compact: false, onDictate: () => {}, onCancel: () => {}, onRecordMeeting }));
    sheet(null);
    expect(document.body.textContent).toContain("Open a note to dictate into it.");
    expect(document.body.textContent).not.toContain("Record a meeting");
    sheet(() => {});
    expect(document.body.textContent).toContain("Record a meeting");
  });

  test("Settings › Meetings keeps the consent and dictation, and nothing about recording", () => {
    let demo: ConsoleData | null = null;
    mount(createElement(function Demo() {
      demo = useDemoConsoleData();
      return null;
    }));
    const data = (enabled: boolean) => ({ ...demo!, demo: false, contextPlugins: said(enabled) }) as unknown as ConsoleData;
    const page = mount(createElement(SettingsPane, { data: data(false), section: "meetings" }));
    expect(page.textContent).toBe("MeetingsMeetingsOffAI transcriptsDictation");
    act(() => sayMeetingsOff("elsewhere", "own"));
    const shared = { ...data(true), selectedContextId: "team", contexts: at("team", said(true)).contexts };
    expect(mount(createElement(SettingsPane, { data: shared, section: "meetings" })).textContent).toBe("MeetingsMeetingsOff in your own workspaceAI transcriptsDictation");
  });
});
