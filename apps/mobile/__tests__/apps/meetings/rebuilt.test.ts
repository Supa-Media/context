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

import { act, createElement as h, type ReactElement } from "react";
import { AllMeetings, PhoneMeetings } from "@context/meetings/screens";
import { noteHref } from "../../../features/console/nav";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { meetingHref } from "../../../features/meetings/route";
import { meetings } from "../../../features/meetings/controller";
import { MeetingsTable } from "../../../features/meetings/table/MeetingsTable";
import { close, draw, server } from "./draw";
import { CLOUD, device, filed, FROM, listed, NOW, over, planned, record } from "./madeUp";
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
    // Starting a meeting is the host's still, so a start that failed is told to the page in the words the old one found.
    rebuilt: (_wide, state) => h(PhoneMeetings, { app: meetingsApp, notes: server.notes ?? null, today: state.calendar?.meetings ?? [], onJoin: nothing, problem: state.refuses === undefined ? null : state.says[0]!, ...go }),
    inside: (box) => [...box.querySelector('[data-testid="meetings-back"]')!.parentElement!.parentElement!.children].slice(1),
    drawn: (box) => [...box.children],
  },
];

beforeEach(() => {
  mockServer = server;
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  jest.useRealTimers();
});

/** One element a line, so a failure names the one that differs. React's own ids count what was drawn before. */
const lines = (parts: readonly Element[]) => parts.map((each) => each.outerHTML).join("\n").replaceAll("><", ">\n<").replaceAll(/[:«]r[0-9a-z]+[:»]/g, "id").split("\n");

/** Where each row leads. */
function opened(parts: readonly Element[]): string[] {
  mockWent.length = 0;
  for (const row of parts.flatMap((part) => [...part.querySelectorAll<HTMLElement>('[data-testid="meetings-row"], [data-testid="meetings-row"] [role="button"]')])) act(() => row.click());
  return [...mockWent];
}

for (const { screen, old, rebuilt, inside, drawn } of PAIRS) {
  // The question before sound goes to the cloud is asked by whoever starts a meeting, not by the page.
  const states = screen.states.filter((state) => state.device.capture !== CLOUD);
  describe.each(screen.widths)(`${screen.screen} on a %s`, (width) => {
    test.each(states.map((state) => [state.name, state] as const))("%s", async (_name, state) => {
      const wide = width === "computer";
      const before = await draw({ ...screen, draw: old }, state, width);
      const was = inside(before.box, wide);
      const [html, places] = [lines(was), opened(was)];
      const press = state.press?.filter((id) => id !== "meetings-record");
      const after = await draw({ ...screen, draw: rebuilt }, { ...state, press }, width);
      const now = drawn(after.box);
      expect(lines(now)).toEqual(html);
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
  for (const at of steps.keys()) olds.push(lines(inside((await draw({ ...screen, draw: old }, state(at), width)).box, wide)));
  const { box } = await draw({ ...screen, draw: rebuilt }, state(0), width);
  for (const [at, step] of steps.entries()) {
    act(() => void meetings.set(step));
    expect(lines(drawn(box))).toEqual(olds[at]);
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
  const page = () => h(PhoneMeetings, { app: meetingsApp, notes: [], today, onJoin: ({ id }) => void joined.push(id), problem: null, ...go });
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
