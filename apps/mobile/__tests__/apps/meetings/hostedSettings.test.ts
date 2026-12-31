/**
 * @jest-environment jsdom
 */

/**
 * Meetings in Settings with Context's part of it (`features/meetings/host/MeetingsPanel.tsx`) is today's whole panel, for
 * whoever has an account, and keeps what is chosen the way today's does (SUPA-543).
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

let mockSaved: unknown = null;
let mockSaves: unknown[] = [];
let mockKeeps = true;
jest.mock("convex/react", () => ({
  ...jest.requireActual<object>("convex/react"),
  useConvex: () => mockClient,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQuery: () => mockSaved,
  useAction: () => async () => null,
  useMutation: () => async (args: unknown) => {
    mockSaves.push(args);
    if (!mockKeeps) throw new Error("offline");
  },
}));
const mockClient = { query: async () => null, mutation: async () => null, onUpdate: () => () => {} };
let mockAgain = 0;
jest.mock("../../../features/meetings/scheduled", () => ({ ...jest.requireActual<object>("../../../features/meetings/scheduled"), refreshScheduledMeetings: () => void (mockAgain += 1) }));

import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { act, createElement as h } from "react";
import { MeetingsPanel as Old } from "../../../features/console/settings/panels/MeetingsPanel";
import type { ConsoleData } from "../../../features/console/types";
import { askForCallAudioAgain, noteCallAudioShare, STOP_ASKING_AFTER } from "../../../features/meetings/capture";
import { MeetingsPanel } from "../../../features/meetings/host/MeetingsPanel";
import { setShellAskBefore } from "../../../features/meetings/shellCalendar";
import { close, draw } from "./draw";
import { lines } from "./lines";
import { ASKS_TO_SHARE, device, NOW } from "./madeUp";
import { SCREENS } from "./states";

const calendar = (email: string, on = true) => ({ connectionId: email, email, syncServices: { gmail: true, calendar: on, chat: false }, syncStatus: "ok", sync: { kind: "never" } });
const data = (more: object = {}) =>
  ({ selectedContextId: "c", contexts: [{ id: "c", kind: "personal" }], googleConnections: [calendar("Ada@example.test"), calendar("mail@example.test", false), calendar("crew@example.test")], ...more }) as unknown as ConsoleData;
const open = (panel: typeof Old, of = data()) => draw({ ...SCREENS[0]!, draw: () => h(panel, { data: of }) }, { name: "", device: device([], { capture: ASKS_TO_SHARE }), says: [] }, "computer");
const press = (id: string) => act(async () => {
  document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click();
  jest.runOnlyPendingTimers();
});

beforeEach(() => {
  mockSaved = null;
  mockSaves = [];
  mockKeeps = true;
  mockAgain = 0;
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  askForCallAudioAgain();
  setShellAskBefore(60_000);
  delete (globalThis as { desktop?: unknown }).desktop;
  jest.useRealTimers();
});

const CHOSEN = { calendarsOff: ["crew@example.test"], askBeforeMs: null, updatedAt: 1 };
test.each<[string, ConsoleData, unknown, boolean]>([
  ["nothing chosen yet", data(), null, false],
  ["still being asked of the server", data(), undefined, false],
  ["a calendar off, and never asked", data(), CHOSEN, false],
  ["a browser that gave up on the call", data(), null, true],
  ["a shared workspace", data({ contexts: [{ id: "c", kind: "shared" }] }), CHOSEN, false],
  ["the demo", data({ demo: true }), CHOSEN, false],
  ["no workspace open", data({ selectedContextId: "gone", contexts: [] }), CHOSEN, false],
])("is as today's: %s", async (_name, of, saved, gaveUp) => {
  mockSaved = saved;
  if (gaveUp) for (let share = 0; share < STOP_ASKING_AFTER; share += 1) noteCallAudioShare(false);
  const before = lines([(await open(Old, of)).box]);
  expect(lines([(await open(MeetingsPanel, of)).box])).toEqual(before);
  expect(before.join().includes("Try again")).toBe(gaveUp);
});

test.each([["today's", Old], ["the new one", MeetingsPanel]])("a choice shows at once, reaches this Mac, is saved, and says when it wasn't: %s", async (_name, panel) => {
  const shell = fakeDesktopBridge();
  (globalThis as { desktop?: unknown }).desktop = shell.bridge;
  const { box } = await open(panel);
  await press("meeting-join-calendar-0");
  expect(box.querySelector('[data-testid="meeting-join-calendar-0"]')!.getAttribute("aria-checked")).toBe("false");
  expect([mockSaves, mockAgain]).toEqual([[{ calendarsOff: ["ada@example.test"], askBeforeMs: 60_000 }], 1]);
  mockKeeps = false;
  await press("meeting-join-ask");
  await press("meeting-join-ask-option-never");
  expect(mockSaves.at(-1)).toEqual({ calendarsOff: ["ada@example.test"], askBeforeMs: null });
  expect(shell.upcomingPushes.at(-1)?.askBeforeMs).toBeNull();
  expect([box.textContent!.includes("Couldn't save that."), box.textContent!.includes("Don't ask"), mockAgain]).toEqual([true, true, 1]);
});

test("a browser that gave up on the call is asked again from here, and the row goes", async () => {
  for (let share = 0; share < STOP_ASKING_AFTER; share += 1) noteCallAudioShare(false);
  const { box } = await open(MeetingsPanel);
  await press("meetings-call-audio-try-again");
  expect(box.textContent).not.toContain("Try again");
});
