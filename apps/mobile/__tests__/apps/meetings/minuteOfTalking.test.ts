/**
 * @jest-environment jsdom
 */

/**
 * What a minute of talking makes each Meetings screen draw again: the clock every second, the sound ten times a second
 * and a line of words every five, through the real controller. The number is the elements handed to React as JSX, which
 * is the same on every machine; what is made with `createElement` is not counted, so a rebuilt page is written as JSX
 * too. On 2026-12-31 the five came to 16,005, 9,298, 7,316, 8,210 and 4,918; each limit is a quarter over, so a change
 * to a shared control has room, and only goes down. All meetings is the dearest because each line of words draws all of
 * its rows again, though none of them changed. The rebuilt tab came to 4,538,
 * the rebuilt meeting to 3,841 on both and the rebuilt pill to 4,080, nearly all of it the moving meter. A rebuilt page has to cost less than the page it replaces (SUPA-543).
 *
 * SABOTAGE, each applied, run and reverted: the table's clock at a second instead of a minute fails
 * "all meetings" (78,958); the page listening to the sound itself, and not only its meter, fails "a meeting" on both.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

let mockHanded = 0;
jest.mock("react/jsx-runtime", () => mockCounted(jest.requireActual("react/jsx-runtime")));
jest.mock("react/jsx-dev-runtime", () => mockCounted(jest.requireActual("react/jsx-dev-runtime")));
function mockCounted(real: unknown): object {
  const runtime = real as Record<string, unknown>;
  const counted = (name: string) => (...args: unknown[]) => ((mockHanded += 1), (runtime[name] as (...args: unknown[]) => unknown)(...args));
  return { ...runtime, ...Object.fromEntries(["jsx", "jsxs", "jsxDEV"].filter((name) => typeof runtime[name] === "function").map((name) => [name, counted(name)])) };
}
jest.mock("../../../features/meetings/usePastMeetings", () => ({ usePastMeetings: () => mockListed }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
jest.mock("expo-router", () => ({
  useFocusEffect: (effect: () => void | (() => void)) => (require("react") as typeof import("react")).useEffect(effect, [effect]),
  useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {}, canGoBack: () => true }),
  useLocalSearchParams: () => ({}),
  useGlobalSearchParams: () => ({}),
  usePathname: () => "/",
}));
const mockListed: unknown[] = [];

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement as h, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { AllMeetings, MeetingPage as RebuiltPage, MeetingsTab as RebuiltTab, PhoneMeetings, RecordingPill } from "@context/meetings/screens";
import { MeetingsTab } from "../../../features/console/aside/MeetingsTab";
import { fakeRecorder } from "../../../features/meetings/capture";
import { publishRecorderSplit } from "../../../features/recordings";
import { publishRecorderLevel } from "../../../features/recordings/level";
import { FloatingRecordingPill } from "../../../features/meetings/components/RecordingPill";
import { meetings } from "../../../features/meetings/controller";
import { fakeGateway } from "../../../features/meetings/fakeGateway";
import { MeetingPage } from "../../../features/meetings/page/MeetingPage";
import { MeetingsTable } from "../../../features/meetings/table/MeetingsTable";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { hearSound, hearWords } from "../../../features/meetings/screensHost";
import { memoryStore } from "../../../features/offline/memory";
import { FROM, listed, NOW, said } from "./madeUp";

const nothing = () => {};
const recorder = fakeRecorder({ systemAudio: true });
let id = "";
let unmount = nothing;

beforeEach(async () => {
  jest.useFakeTimers({ now: NOW });
  mockListed.splice(0, mockListed.length, ...Array.from({ length: 50 }, (_, n) => listed(`Meeting ${n}`, n + 1)));
  await act(async () => {
    meetings.reset();
    await meetings.configure({ workspaceId: "w1", store: memoryStore(), gateway: fakeGateway({}), recorder, device: { platform: "web" }, persistDebounceMs: 0 });
    id = await meetings.start({ title: "Crew meeting" });
  });
});
afterEach(async () => {
  act(() => unmount());
  await act(async () => void (await meetings.end()));
  jest.useRealTimers();
});

function drawn(element: ReactElement, width: number): HTMLElement {
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  act(() => void window.dispatchEvent(new Event("resize")));
  const box = document.createElement("div");
  document.body.replaceChildren(box);
  const root = createRoot(box);
  unmount = () => root.unmount();
  act(() => root.render(element));
  return box;
}

async function talkForAMinute(): Promise<number> {
  const before = mockHanded;
  for (let tenth = 1; tenth <= 600; tenth += 1) {
    await act(async () => {
      const level = 0.4 + 0.3 * Math.sin(tenth);
      publishRecorderSplit({ you: level, call: level / 2 });
      publishRecorderLevel(level);
      if (tenth % 50 === 0) recorder.emit(said(tenth / 50) as never);
      await jest.advanceTimersByTimeAsync(100);
    });
  }
  return mockHanded - before;
}

const page = (wide: boolean) =>
  h(RebuiltPage, { app: meetingsApp, id, wide, leading: null, typing: false, onDoneTyping: nothing, hear: hearSound, hearWords, browser: null, onMacApp: nothing, onNote: nothing, onGone: nothing, onRecordAgain: nothing, onCopy: async () => true });

test.each<[string, number, number, () => ReactElement]>([
  ["all meetings, 51 of them", 1280, 20_000, () => h(MeetingsTable, { wide: true, from: FROM, onOpenMeeting: nothing, onOpenNote: nothing })],
  ["the Meetings tab", 1280, 11_600, () => h(MeetingsTab, { onOpenNote: nothing, pastFrom: FROM })],
  ["a meeting on a phone", 390, 9_100, () => h(MeetingPage, { meetingId: id, onBack: nothing, onNote: nothing })],
  ["a meeting on a computer", 1280, 10_200, () => h(MeetingPage, { meetingId: id, wide: true, onBack: nothing, onNote: nothing })],
  ["the recording pill", 390, 6_100, () => h(FloatingRecordingPill)],
  ["all meetings, rebuilt", 1280, 150, () => h(AllMeetings, { app: meetingsApp, notes: mockListed as never, wide: true, onMeeting: nothing, onNote: nothing })],
  ["the phone's Meetings page, rebuilt", 390, 150, () => h(PhoneMeetings, { app: meetingsApp, notes: mockListed as never, today: [], onJoin: nothing, onMeeting: nothing, onNote: nothing })],
  ["the Meetings tab, rebuilt", 1280, 5_700, () => h(RebuiltTab, { app: meetingsApp, notes: mockListed as never, today: { meetings: [], reconnect: [], unanswered: [], unavailable: false }, beside: false, resume: null, hear: hearSound, browser: null, onReconnect: null, onMacApp: nothing, onNew: nothing, onJoin: nothing, onAll: nothing, onNote: nothing, onMeeting: nothing })],
  ["the pill, rebuilt", 390, 4_800, () => h(RecordingPill, { app: meetingsApp, hear: hearSound, place: "floating", onOpen: nothing })],
  ["a meeting on a phone, rebuilt", 390, 4_800, () => page(false)],
  ["a meeting on a computer, rebuilt", 1280, 4_800, () => page(true)],
])("%s", async (_name, width, most, element) => {
  const box = drawn(element(), width);
  expect(box.textContent).toMatch(/Crew meeting|Recording/);
  const cost = await talkForAMinute();
  expect(meetings.getSnapshot().live?.session.transcript).toHaveLength(12);
  expect(cost).toBeLessThanOrEqual(most);
});
