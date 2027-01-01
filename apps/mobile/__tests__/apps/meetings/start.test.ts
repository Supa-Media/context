/**
 * @jest-environment jsdom
 */

/**
 * What one press of New meeting, or of a meeting on the calendar, does: what is asked, in which order, what is started,
 * and what is said when nothing is. `everyState.test.ts` holds what each question says (SUPA-543).
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

jest.mock("expo-router", () => ({ useFocusEffect: () => {}, useRouter: () => ({ push: () => {} }), useLocalSearchParams: () => ({}), useGlobalSearchParams: () => ({}), usePathname: () => "/" }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { act, createElement as h, createRef } from "react";
import { StartMeeting, type RecordingComputer, type StartMeetingKeys } from "@context/meetings/screens";
import { meetings } from "../../../features/meetings/controller";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { close, draw } from "./draw";
import { ASKS_TO_SHARE, device, ID, NOW, planned, record } from "./madeUp";

const did: unknown[] = [];
const keys = createRef<StartMeetingKeys>();
let answer: () => Promise<unknown>;
const does = (name: string) => () => void did.push(name);
const app = { state: meetingsApp.state, actions: { ...meetingsApp.actions, start: (input: object) => (did.push(["start", input]), answer()) } } as typeof meetingsApp;
const computer = (more: Partial<RecordingComputer> = {}): RecordingComputer => ({ ready: false, connecting: false, words: null, check: async () => "not-connected", connect: does("connect"), leave: () => {}, ...more });

const open = (more: object = {}, on = device()) =>
  draw({ screen: "", widths: [], states: [], draw: () =>
    h(StartMeeting, {
      ref: keys, app, hasPlace: true, onClaimName: does("claim"), computer: null, consent: (run: () => void) => (did.push("consent"), run()), asksToShare: () => false,
      browser: "Chrome", onMacApp: does("mac app"), onCall: (url: string) => void did.push(["call", url]), onShow: (id: string) => void did.push(["show", id]), ...more,
    }) }, { name: "", device: on, says: [] }, "computer");
const start = () => act(async () => keys.current!.start());
const press = (id: string) => act(async () => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`)!.click());
const says = () => document.body.textContent;

beforeEach(() => {
  did.length = 0;
  answer = async () => ({ ok: true, id: ID });
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  jest.useRealTimers();
});

test("one press records, asks nothing, and shows the meeting", async () => {
  await open();
  await start();
  expect(did).toEqual(["consent", ["start", {}], ["show", ID]]);
  expect(says()).toBe("");
});

test("two presses in the same moment are one meeting", async () => {
  await open();
  await act(async () => (keys.current!.start(), keys.current!.start()));
  expect(did.filter((each) => Array.isArray(each) && each[0] === "start")).toHaveLength(1);
});

test("a press while one records shows that one", async () => {
  await open({}, device([record({ state: "recording" })]));
  await start();
  expect(did).toEqual([["show", ID]]);
});

test("nothing is started until consent has been answered", async () => {
  let run = () => {};
  await open({ consent: (then: () => void) => void (run = then) });
  await start();
  expect(did).toEqual([]);
  await act(async () => run());
  expect(did).toEqual([["start", {}], ["show", ID]]);
});

test.each([
  ["recording-elsewhere", "Another tab of this browser is recording"],
  ["failed", "Check that your browser or system settings allow the microphone"],
  ["not-ready", "This device has not opened your context yet"],
])("a start refused with %s says why", async (why, words) => {
  answer = async () => ({ ok: false, why });
  await open();
  await start();
  expect(says()).toContain(words);
  await press("meeting-refusal-close");
  expect(says()).toBe("");
  // The next press is a fresh one.
  await start();
  expect(did.filter((each) => each === "consent")).toHaveLength(2);
});

test("a start that was refused is tried again in one press, with the meeting it was for", async () => {
  answer = async () => ({ ok: false, why: "failed" });
  await open();
  await act(async () => keys.current!.join(planned("a", "Leadership weekly", 5, null)));
  const first = did.find((each) => Array.isArray(each) && each[0] === "start");
  did.length = 0;
  answer = async () => ({ ok: true, id: ID });
  await press("meeting-refusal-again");
  expect(did).toEqual([first, ["show", ID]]);
  expect(says()).toBe("");
});

test("one discarded as it opened says nothing, and one that turns out to be running is shown", async () => {
  await open();
  answer = async () => ({ ok: false, why: "not-now" });
  await start();
  expect(says()).toBe("");
  answer = async () => ({ ok: false, why: "already-recording", id: ID });
  await start();
  expect(did.at(-1)).toEqual(["show", ID]);
});

test("a device still being read, and somebody with no workspace, start nothing", async () => {
  await open({}, device([], { status: "loading" }));
  await start();
  expect(says()).toContain("This device has not opened your context yet");
  await open({ hasPlace: false });
  await start();
  await press("meeting-refusal-claim");
  expect(did).toEqual(["claim"]);
});

test("a browser about to ask for the screen is explained first, and Continue is the press it needs", async () => {
  await open({ asksToShare: () => true });
  await start();
  expect(did).toEqual(["consent"]);
  expect(says()).toContain("Chrome will ask to share your screen.");
  // Nothing may come between the press and the start, or the browser refuses to ask.
  act(() => {
    document.body.querySelector<HTMLElement>('[data-testid="meeting-call-audio-primer-continue"]')!.click();
    expect(did.at(-1)).toEqual(["start", {}]);
  });
  await start();
  await press("meeting-call-audio-primer-room");
  expect(did.filter(Array.isArray).filter(([what]) => what === "start").at(-1)).toEqual(["start", { callAudio: false }]);
});

const EVENT = { ...planned("event", "Yard call", 1), attendees: [{ name: "Ada", self: true }, { name: "Ife", email: "ife@example.test" }] } as ReturnType<typeof planned>;
const JOINED = { title: "Yard call", people: [{ name: "Ife", email: "ife@example.test" }], event: { id: "event", callUrl: EVENT.conferenceUrl } };

test("joining opens the call in the same press, and names the meeting and its guests", async () => {
  await open();
  await act(async () => keys.current!.join(EVENT));
  expect(did).toEqual([["call", EVENT.conferenceUrl], "consent", ["start", JOINED], ["show", ID]]);
  did.length = 0;
  await act(async () => keys.current!.join(EVENT, true));
  expect(did[0]).toBe("consent");
});

test("where the browser's own prompt needs the press, the call waits for the running meeting", async () => {
  await open({ asksToShare: () => true }, device([], { capture: ASKS_TO_SHARE }));
  await act(async () => keys.current!.join(EVENT));
  await press("meeting-call-audio-primer-continue");
  expect(did).toEqual(["consent", ["start", JOINED], ["show", ID]]);
});

test("a computer that is not connected records nothing until Record is pressed, and then what was asked for", async () => {
  let check: () => Promise<string> = async () => "not-connected";
  await open({ computer: computer({ check: (() => check()) as never }) });
  await act(async () => keys.current!.join(EVENT, true));
  await press("meeting-connect");
  expect(says()).toContain("Connecting this computer…");
  expect(did).toEqual(["consent", "connect"]);
  close();
  did.length = 0;
  await open({ computer: computer({ ready: true, check: (() => check()) as never }) });
  await act(async () => keys.current!.join(EVENT, true));
  check = async () => "ready";
  await press("meeting-connected-record");
  expect(did).toEqual(["consent", "consent", ["start", JOINED], ["show", ID]]);
});

test("Type notes opens no microphone", async () => {
  await open({ computer: computer() });
  await start();
  await press("meeting-type-only");
  expect(did.slice(1)).toEqual([["start", { callAudio: false, typedOnly: true }], ["show", ID]]);
});

test("a computer that doesn't answer says so, and one left meanwhile starts nothing", async () => {
  await open({ computer: computer({ check: async () => "no-answer" }) });
  await start();
  expect(says()).toContain("This computer didn’t answer.");
  await open({ computer: computer({ check: async () => "left" }) });
  await start();
  expect(says()).toBe("");
  let ready = (_answer: "ready") => {};
  await open({ computer: computer({ check: () => new Promise((done) => (ready = done)) }) });
  await start();
  act(() => void meetings.set(device([record({ state: "recording" })])));
  await act(async () => ready("ready"));
  expect(did.filter(Array.isArray)).toEqual([]);
});
