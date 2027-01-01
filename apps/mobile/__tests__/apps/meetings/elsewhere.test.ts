/**
 * @jest-environment jsdom
 */

/**
 * A meeting's link opened where its recording isn't: its note is opened, by the id the note carries, and a meeting
 * another tab is still recording says so (Dev2, 2026-12-31: "on web, why am I getting this for meetings?").
 *
 * SABOTAGE, each applied, run and reverted: finding the note by its path, going to it while another tab records,
 * asking for the list before the device has answered, and not asking the other tab again each fail their own.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

const mockWent: string[] = [];
let mockNotes: unknown = null;
const mockPast = jest.fn((_from: unknown, _within?: number) => mockNotes);
let mockPlaces: unknown = null;
let mockAccount: string | null = "a";
jest.mock("../../../features/meetings/usePastMeetings", () => ({ usePastMeetings: (from: unknown, within?: number) => mockPast(from, within) }));
jest.mock("../../../features/meetings/useMeetingWorkspaces", () => ({ useMeetingWorkspaces: () => mockPlaces }));
jest.mock("../../../features/offline/account", () => ({
  ...jest.requireActual<object>("../../../features/offline/account"), currentAccount: () => mockAccount,
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("expo-router", () => ({ useFocusEffect: () => {}, useRouter: () => ({ push: () => {}, replace: () => {} }), usePathname: () => "/", useGlobalSearchParams: () => ({}), useLocalSearchParams: () => ({}) }));

import { act, createElement as h } from "react";
import { MeetingPage } from "../../../features/meetings/host/MeetingPage";
import { meetings } from "../../../features/meetings/controller";
import { meetingKey } from "../../../features/meetings/keys";
import { recordings } from "../../../features/meetings/recordings";
import { openStore } from "../../../features/offline/store";
import { close, draw } from "./draw";
import { device, FROM, ID, listed, NOTE, NOW, record } from "./madeUp";
import { SCREENS } from "./states";

const missing = "That meeting is not on this device.";
const inTab = "This meeting is being recorded in another tab";
const PLACES = { from: FROM, others: [] as { id: string; slug: string }[], ownId: "w", openId: "w" };
const open = (on = device()) =>
  draw({ ...SCREENS[0]!, draw: () => h(MeetingPage, { meetingId: ID, onBack: () => {}, onNote: (...to: unknown[]) => void mockWent.push(to.slice(1).join(" ")) }) }, { name: "", device: on, says: [] }, "phone");
/** What the recording tab has written down by the time it lets go. */
const leaves = (more: object) => openStore().set(meetingKey("w1", ID), JSON.stringify({ ...record({ state: "finalizing" }), ...more }));
const settle = (ms = 0) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const mine = () => [listed("Another", 1, { path: "0-inbox/another.md" }), listed("Renamed since", 0, { path: "1-projects/renamed.md", slug: "harbor", meetingId: ID })];

let held: ReadonlySet<string>;
let asked: { mock: { calls: unknown[] } };
beforeEach(() => {
  mockWent.length = 0;
  mockNotes = null;
  mockPlaces = PLACES;
  mockAccount = "a";
  mockPast.mockClear();
  localStorage.clear();
  held = new Set();
  asked = jest.spyOn(recordings.tabs, "elsewhere").mockImplementation(async () => held);
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test("its note is opened in the page's place, wherever it was moved to", async () => {
  mockNotes = mine();
  const { words } = await open();
  await settle();
  expect(mockWent).toEqual(["1-projects/renamed.md harbor"]);
  expect(words()).not.toContain(missing);
  // A list asked for a minute ago may not have a meeting that ended since.
  expect(mockPast.mock.calls.every(([, within]) => within === 5_000)).toBe(true);
});

test("the page says nothing is there only once the server has answered", async () => {
  const { words } = await open();
  await settle();
  expect(words()).toContain("Opening the meeting");
  expect(words()).not.toContain(missing);
});

test("no note of it says so, and a note of another meeting isn't taken for it", async () => {
  mockNotes = [listed("Crew meeting", 0, { path: NOTE, meetingId: "mtg_4444444444444444444" }), listed("No id", 0)];
  const { words } = await open();
  await settle();
  expect(words()).toContain(missing);
  expect(mockWent).toEqual([]);
});

test("one recorded in another tab says so, offers its note, and opens it once that tab has ended it", async () => {
  held = new Set([ID]);
  const { words, box } = await open();
  await settle();
  expect(words()).toContain(inTab);
  expect(box.querySelector('[data-testid="meeting-in-tab-note"]')).toBeNull();
  mockNotes = [];
  await settle(3_000);
  // End lets go of the recording before the note is written.
  await leaves({});
  held = new Set();
  await settle(3_000);
  expect(words()).toContain("Opening the meeting");
  mockNotes = mine();
  await settle(10_000);
  expect(mockWent).toEqual(["1-projects/renamed.md harbor"]);
  const before = asked.mock.calls.length;
  await settle(30_000);
  expect(asked.mock.calls.length).toBe(before);
});

test("one whose note never comes after the other tab ended it says so in the end", async () => {
  held = new Set([ID]);
  mockNotes = [];
  const { words } = await open();
  await leaves({});
  held = new Set();
  await settle(3_000);
  for (let n = 0; n < 11; n += 1) await settle(10_000);
  expect(words()).not.toContain(missing);
  await settle(10_000);
  expect(words()).toContain(missing);
  const reads = mockPast.mock.calls.length;
  await settle(60_000);
  expect(mockPast.mock.calls.length).toBe(reads);
});

test("one discarded in the other tab is not followed to the note on its way to the trash", async () => {
  held = new Set([ID]);
  mockNotes = mine();
  const { words } = await open();
  await settle();
  await leaves({ discarding: true });
  held = new Set();
  await settle(3_000);
  await settle(20_000);
  expect(mockWent).toEqual([]);
  expect(words()).toContain(missing);
});

test("a note moved while the other tab recorded is opened where it is now", async () => {
  held = new Set([ID]);
  mockNotes = mine();
  await open();
  await settle();
  await leaves({});
  mockNotes = [listed("Moved", 0, { path: "1-projects/moved.md", slug: "harbor", meetingId: ID })];
  held = new Set();
  await settle(3_000);
  await settle(10_000);
  expect(mockWent).toEqual(["1-projects/moved.md harbor"]);
});

test("one that was here and is discarded is not looked for", async () => {
  await open(device([record({ state: "recording" })]));
  await act(async () => void meetings.set(device()));
  await settle();
  expect(asked).not.toHaveBeenCalled();
  expect(mockPast).not.toHaveBeenCalled();
});

test("its note, already saved, can be opened while the other tab records", async () => {
  held = new Set([ID]);
  mockNotes = mine();
  const { box } = await open();
  await settle();
  expect(mockWent).toEqual([]);
  act(() => box.querySelector<HTMLElement>('[data-testid="meeting-in-tab-note"]')!.click());
  expect(mockWent).toEqual(["1-projects/renamed.md harbor"]);
});

test("the server is asked nothing while the device is loading, or when it has the meeting", async () => {
  await open(device([], { status: "loading" }));
  await settle();
  close();
  await open(device([record({ state: "recording" })]));
  await settle();
  expect(mockPast).not.toHaveBeenCalled();
  expect(asked).not.toHaveBeenCalled();
});

test("somebody with no account is told at once, and workspaces that never answer end the wait", async () => {
  mockAccount = null;
  const visitor = await open();
  await settle();
  expect(visitor.words()).toContain(missing);
  close();
  mockAccount = "a";
  mockPlaces = null;
  const { words } = await open();
  await settle(9_000);
  expect(words()).not.toContain(missing);
  await settle(1_000);
  expect(words()).toContain(missing);
  close();
  mockPlaces = PLACES;
  const silent = await open();
  await settle(10_000);
  expect(silent.words()).toContain(missing);
});

test("one this browser lets go while its page is open opens its note", async () => {
  mockNotes = mine();
  await open(device([record({ state: "complete", notePath: "0-inbox/sync.md" })]));
  await settle();
  const went = mockWent.length;
  await act(async () => void meetings.set(device()));
  await settle();
  expect(mockWent.slice(went)).toEqual(["1-projects/renamed.md harbor"]);
});

test("one filed in a workspace that is neither theirs nor open is found there, and only then asked for", async () => {
  const others = [{ id: "c", slug: "crew" }];
  mockPlaces = { ...PLACES, others };
  const lists = new Map<unknown, unknown>([[FROM, []], [others, null]]);
  mockPast.mockImplementation((from) => lists.get(from));
  const { words } = await open();
  await settle();
  expect(words()).not.toContain(missing);
  lists.set(others, [listed("Theirs", 0, { path: "notes/sync.md", slug: "crew", meetingId: ID })]);
  await settle(500);
  close();
  await open();
  await settle();
  expect(mockWent).toEqual(["notes/sync.md crew"]);
  mockPast.mockClear();
  close();
  mockWent.length = 0;
  lists.set(FROM, mine());
  await open();
  await settle();
  expect(mockWent).toEqual(["1-projects/renamed.md harbor"]);
  expect(mockPast.mock.calls.some(([from]) => from === others)).toBe(false);
  mockPast.mockImplementation(() => mockNotes);
});
