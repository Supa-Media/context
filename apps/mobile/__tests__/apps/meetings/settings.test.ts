/**
 * @jest-environment jsdom
 */

/**
 * Meetings' rows in Settings, drawn by the app's package: what each place shows, and that each does what it says (SUPA-543).
 * `hostedSettings.test.ts` has the panel Context draws round them.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

import { createElement as h, type ReactElement } from "react";
import { MeetingSettings, type JoinChoices } from "@context/meetings/screens";
import { MeetingsPanel } from "../../../features/meetings/host/MeetingsPanel";
import type { ConsoleData } from "../../../features/console/types";
import { askForCallAudioAgain, noteCallAudioShare, STOP_ASKING_AFTER } from "../../../features/meetings/capture";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { close, draw } from "./draw";
import { ASKS_TO_SHARE, device, NOW, VOICE_ONLY } from "./madeUp";
import { SCREENS, type State } from "./states";

const nothing = () => {};
const SCREEN = SCREENS.find((each) => each.screen === "which calendars to join from")!;
const HEARS_BOTH = { ...ASKS_TO_SHARE, systemAudioNeedsPicker: false };
const quiet = { givenUp: null, onAskAgain: nothing, onMacApp: nothing };

const app = (more: object = {}) =>
  h(MeetingSettings, { app: meetingsApp, personal: true, thisComputer: null, soundToWords: null, callAudio: quiet, joining: null, ...more });
const at = async (page: ReactElement, state: Partial<State>, width: "phone" | "computer" = "computer") =>
  draw({ ...SCREEN, draw: () => page }, { name: "", device: device(), says: [], ...state }, width);

beforeEach(() => void jest.useFakeTimers({ now: NOW }));
afterEach(() => {
  close();
  askForCallAudioAgain();
  jest.useRealTimers();
});

describe.each(["phone", "computer"] as const)("on a %s", (width) => {
  // The demo has no account, so what Context hands in is absent.
  const panel = (kind: string) => h(MeetingsPanel, { data: { demo: true, selectedContextId: "c", contexts: [{ id: "c", kind }] } as unknown as ConsoleData });

  test.each<[string, string, State["device"]["capture"], boolean, [here: boolean, how: boolean, again: boolean]]>([
    ["hears both sides", "personal", HEARS_BOTH, false, [true, false, false]],
    ["asks to share the screen", "personal", ASKS_TO_SHARE, false, [true, true, false]],
    ["hears your side only", "personal", VOICE_ONLY, false, [true, true, false]],
    ["a shared workspace", "shared", VOICE_ONLY, false, [false, true, false]],
    ["gave up asking", "personal", ASKS_TO_SHARE, true, [true, true, true]],
    ["gave up asking, where nothing is asked", "personal", HEARS_BOTH, true, [true, false, false]],
  ])("%s", async (_name, kind, capture, gaveUp, [here, how, again]) => {
    if (gaveUp) for (let share = 0; share < STOP_ASKING_AFTER; share += 1) noteCallAudioShare(false);
    const { box } = await at(panel(kind), { device: device([], { capture }) }, width);
    expect(box.textContent!.includes("In your personal workspace")).toBe(!here);
    // No switch beside it: the whole call is always taken where a build can, and a build that can't says so.
    expect(box.textContent).toContain(capture === VOICE_ONLY ? "Your side only" : "Both sides");
    expect([box.textContent!.includes("meetings / YYYY-MM"), box.querySelector('[data-testid="meetings-audio-how"]') !== null, box.textContent!.includes("Try again")]).toEqual([here, how, again]);
  });

  test.each<[string, JoinChoices, boolean, string, boolean]>([
    ["one on and one off, asked five minutes before", { off: ["crew@example.test"], askBeforeMs: 300_000 }, false, "5 minutes before", false],
    ["never asked, and not saved", { off: [], askBeforeMs: null }, true, "Don't ask", true],
  ])("joining: %s", async (_name, choices, problem, ask, said) => {
    const calendars = ["Ada@example.test", "crew@example.test"];
    const { box } = await at(app({ joining: { calendars, choices, problem, onChange: nothing } }), {}, width);
    const on = [0, 1].map((each) => box.querySelector(`[data-testid="meeting-join-calendar-${each}"]`)!.getAttribute("aria-checked"));
    expect(on).toEqual(["true", String(!choices.off.length)]);
    expect(box.textContent).toContain(ask);
    expect(box.textContent!.includes("Couldn't save that.")).toBe(said);
  });
});

test.each([
  ["a browser's own choices, not a tab to find", ASKS_TO_SHARE, /Both sides of a call.*Entire screen.*system audio/],
  ["that the far side is not recorded", VOICE_ONLY, /far side of a call is not recorded/],
])("How says %s", async (_name, capture, words) => {
  const { box } = await at(app(), { device: device([], { capture }), press: ["meetings-audio-how"] });
  expect(box.textContent).toMatch(words);
  expect(box.textContent).not.toMatch(/turn (this|it) off|\btab\b/i);
});

test("with no calendar connected it says where to connect one", async () => {
  const { box } = await at(app({ joining: { calendars: [], choices: { off: [], askBeforeMs: 60_000 }, problem: false, onChange: nothing } }), {});
  expect(box.textContent).toContain("No calendar connected");
});

test("what Context hands in stands where it does today: this computer first, then the sound", async () => {
  const words = (await at(app({ thisComputer: h("b", null, "This Mac"), soundToWords: h("b", null, "Cloud transcription") }), {})).box.textContent!;
  const order = ["This Mac", "Save to", "Cloud transcription", "Call audio"].map((each) => words.indexOf(each));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  expect(order).not.toContain(-1);
});

test("a calendar goes off and on by its address in lower case, once, and keeps the other choices", async () => {
  const kept: JoinChoices[] = [];
  const joining = (off: string[]) => ({ calendars: ["Ada@example.test"], choices: { off, askBeforeMs: null }, problem: false, onChange: (next: JoinChoices) => void kept.push(next) });
  await at(app({ joining: joining(["crew@example.test"]) }), { press: ["meeting-join-calendar-0"] });
  await at(app({ joining: joining(["crew@example.test", "ada@example.test"]) }), { press: ["meeting-join-calendar-0"] });
  expect(kept).toEqual([{ off: ["crew@example.test", "ada@example.test"], askBeforeMs: null }, { off: ["crew@example.test"], askBeforeMs: null }]);
});

test("when the Mac asks is picked from the menu", async () => {
  const kept: JoinChoices[] = [];
  const joining = { calendars: [], choices: { off: ["ada@example.test"], askBeforeMs: 60_000 }, problem: false, onChange: (next: JoinChoices) => void kept.push(next) };
  for (const key of ["1", "5", "never"]) await at(app({ joining }), { press: ["meeting-join-ask", `meeting-join-ask-option-${key}`] });
  expect(kept.map((each) => each.askBeforeMs)).toEqual([60_000, 300_000, null]);
  expect(kept.map((each) => each.off)).toEqual([["ada@example.test"], ["ada@example.test"], ["ada@example.test"]]);
});

test("a browser that gave up is asked again, or left for the Mac app", async () => {
  const did: string[] = [];
  const callAudio = { givenUp: { browser: null, meetings: 2 }, onAskAgain: () => void did.push("again"), onMacApp: () => void did.push("mac app") };
  const { words } = await at(app({ callAudio }), { device: device([], { capture: ASKS_TO_SHARE }), press: ["meetings-call-audio-try-again", "meetings-call-audio-mac-app"] });
  expect(did).toEqual(["again", "mac app"]);
  expect(words()).toContain("isn't working in this browser");
  const named = await at(app({ callAudio: { ...callAudio, givenUp: { browser: "Chrome", meetings: 3 } } }), { device: device([], { capture: ASKS_TO_SHARE }) });
  expect(named.words()).toMatch(/isn't working in Chrome[^]*The last 3 meetings/);
});
