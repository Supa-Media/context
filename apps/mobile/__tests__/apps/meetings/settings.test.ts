/**
 * @jest-environment jsdom
 */

/**
 * Meetings' rows in Settings, drawn by the app's package, are today's element for element, and each does what it says
 * (SUPA-543). The comparison goes when the old panel goes.
 */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

import { createElement as h, Fragment, type ReactElement } from "react";
import { MeetingSettings, type JoinChoices } from "@context/meetings/screens";
import { MeetingJoinSettingsView } from "../../../features/console/settings/panels/MeetingJoinSettings";
import { MeetingsPanel } from "../../../features/console/settings/panels/MeetingsPanel";
import { SettingsPage } from "../../../features/console/settings/rows/SettingsRow";
import type { ConsoleData } from "../../../features/console/types";
import { askForCallAudioAgain, browserName, noteCallAudioShare, STOP_ASKING_AFTER } from "../../../features/meetings/capture";
import type { AskBefore } from "../../../features/meetings/joinPreferences";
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
/** React's own ids count what was drawn before. */
const html = () => document.body.innerHTML.replaceAll(/[:«]r[0-9a-z]+[:»]/g, "id").replaceAll("><", ">\n<").split("\n");
const at = async (page: ReactElement, state: Partial<State>, width: "phone" | "computer" = "computer") =>
  draw({ ...SCREEN, draw: () => page }, { name: "", device: device(), says: [], ...state }, width);

beforeEach(() => void jest.useFakeTimers({ now: NOW }));
afterEach(() => {
  close();
  askForCallAudioAgain();
  jest.useRealTimers();
});

describe.each(["phone", "computer"] as const)("on a %s", (width) => {
  // The demo has no account, so what Context hands in is absent from both.
  const old = (kind: string) => h(MeetingsPanel, { data: { demo: true, selectedContextId: "c", contexts: [{ id: "c", kind }] } as unknown as ConsoleData });

  test.each<[string, string, State["device"]["capture"], string[], boolean]>([
    ["hears both sides", "personal", HEARS_BOTH, [], false],
    ["asks to share the screen", "personal", ASKS_TO_SHARE, ["meetings-audio-how"], false],
    ["hears your side only", "personal", VOICE_ONLY, ["meetings-audio-how"], false],
    ["a shared workspace", "shared", VOICE_ONLY, [], false],
    ["gave up asking", "personal", ASKS_TO_SHARE, [], true],
    ["gave up asking, where nothing is asked", "personal", HEARS_BOTH, [], true],
  ])("%s", async (_name, kind, capture, press, gaveUp) => {
    if (gaveUp) for (let share = 0; share < STOP_ASKING_AFTER; share += 1) noteCallAudioShare(false);
    const state = { device: device([], { capture }), press };
    await at(old(kind), state, width);
    const was = html();
    const browser = browserName() === "This browser" ? null : browserName();
    const callAudio = { ...quiet, givenUp: gaveUp ? { browser, meetings: STOP_ASKING_AFTER } : null };
    await at(h(SettingsPage, { title: "Meetings", children: app({ personal: kind === "personal", callAudio }) }), state, width);
    expect(html()).toEqual(was);
    expect(was.join().includes("Try again")).toBe(gaveUp && capture === ASKS_TO_SHARE);
  });

  test.each<[string, string[], string[], number | null, AskBefore, boolean]>([
    ["no calendar", [], [], 60_000, "1", false],
    ["one on and one off, asked five minutes before", ["Ada@example.test", "crew@example.test"], ["crew@example.test"], 300_000, "5", false],
    ["never asked, and not saved", ["ada@example.test"], [], null, "never", true],
  ])("joining: %s", async (_name, calendars, off, askBeforeMs, ask, problem) => {
    const press = ["meeting-join-ask"];
    // The groups over it are the ones compared above.
    await at(h(Fragment, null, app(), h(MeetingJoinSettingsView, { calendars, off, ask, problem, onToggle: nothing, onAsk: nothing })), { press }, width);
    const was = html();
    await at(app({ joining: { calendars, choices: { off, askBeforeMs }, problem, onChange: nothing } }), { press }, width);
    expect(html()).toEqual(was);
  });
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
