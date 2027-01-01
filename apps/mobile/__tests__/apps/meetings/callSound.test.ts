/**
 * @jest-environment jsdom
 */

/**
 * ONE SIDE OF A CALL, SAID WHERE IT CANNOT BE MISSED, WITH THE FIX BESIDE IT. People recorded whole calls that held only
 * their own voice.
 *
 * SABOTAGE: the press kept in the desktop app fails "no press"; the band kept once a meeting is over fails "over".
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement as h } from "react";
import { CallSound, type ComputerBrowser } from "../../../../../packages/meetings/screens/CallSound";
import { meetings } from "../../../features/meetings/controller";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { computerBrowser } from "../../../features/meetings/screensHost";
import { close, draw } from "./draw";
import { ASKS_TO_SHARE, device, filed, NOW, record, VOICE_ONLY } from "./madeUp";
import { SCREENS } from "./states";

const MISSING = { callAudioWarning: "Only your voice is being recorded." };
const CHROME = { name: "Chrome", mac: true };
const running = record({ state: "recording" });
const band = async (more: Parameters<typeof device>[1], browser: ComputerBrowser | null = CHROME, records = [running]) => {
  const { box } = await draw({ ...SCREENS[0]!, draw: () => h(CallSound, { app: meetingsApp, browser, onMacApp: () => {}, testID: "band" }) }, { name: "", device: device(records, more), says: [] }, "computer");
  return (id: string) => box.querySelector<HTMLElement>(`[data-testid="${id}"]`);
};
const { shareCallAudio } = meetings;
beforeEach(() => void jest.useFakeTimers({ now: NOW }));
afterEach(() => {
  close();
  Object.assign(meetings, { shareCallAudio });
  jest.useRealTimers();
});

test.each([
  ["a call that is missing", { ...MISSING, capture: ASKS_TO_SHARE }, "band", MISSING.callAudioWarning],
  ["a browser that stopped being asked", { callAudioNote: { kind: "skipped" as const, message: "Recording your voice only." } }, "band-note", "Recording your voice only. Try again"],
  ["a meeting in a room", { callAudioNote: { kind: "room" as const, message: "Recording the room." } }, "band-note", "Recording the room. Add call audio"],
])("%s is said, with the press that asks for it", async (_name, more, id, words) => {
  let shared = 0;
  Object.assign(meetings, { shareCallAudio: async () => ((shared += 1), true) });
  const find = await band(more);
  expect(find(id)!.textContent).toContain(words);
  await act(async () => find("band-share")!.click());
  expect(shared).toBe(1);
});

test("the fix is the one for this browser", async () => {
  const fix = async (name: string) => (await band({ ...MISSING, capture: ASKS_TO_SHARE }, { name, mac: true }))("band")!.textContent!;
  const chrome = await fix("Chrome");
  expect(chrome).toContain("with system audio on");
  expect(chrome).toContain("Allow Chrome in System Settings › Privacy & Security › Screen & System Audio Recording");
  expect(chrome).not.toContain("Quit and reopen");
  const edge = await fix("Edge");
  expect(edge).toContain("Quit and reopen Edge");
  expect(edge).toContain("Mac app");
  expect((await band({ ...MISSING, capture: ASKS_TO_SHARE }, { name: "Chrome", mac: false }))("band-mac")).toBeNull();
});

test("the desktop app's band has no press, because its fix is a system setting", async () => {
  const find = await band(MISSING, null);
  expect([find("band") !== null, find("band-share")]).toEqual([true, null]);
});

test("a computer's browser that can never share a call's sound says so, and a phone does not", async () => {
  expect((await band({ capture: VOICE_ONLY }, { name: "Safari", mac: true }))("band-cannot")!.textContent).toContain("Safari can't hear the call, only your voice.");
  expect((await band({ capture: VOICE_ONLY }, null))("band-cannot")).toBeNull();
});

test.each([
  ["Chrome on a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140.0 Safari/537.36", 0, { name: "Chrome", mac: true }],
  ["Edge on Windows", "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140.0 Safari/537.36 Edg/140.0", 0, { name: "Edge", mac: false }],
  ["Safari on a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1 Version/18.0 Safari/605.1", 0, { name: "Safari", mac: true }],
  ["a browser with no name", "Something/1.0", 0, { name: null, mac: false }],
  ["an iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1", 5, null],
  ["an iPad asking for the computer's page", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1 Version/18.0 Safari/605.1", 5, null],
])("%s is told apart", (_name, userAgent, maxTouchPoints, is) => {
  const was = { userAgent: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints };
  const be = (facts: typeof was) => Object.entries(facts).forEach(([key, value]) => Object.defineProperty(navigator, key, { value, configurable: true }));
  be({ userAgent, maxTouchPoints });
  try {
    expect(computerBrowser()).toEqual(is);
  } finally {
    be(was);
  }
});

test("nothing is said when both sides are recorded, or once the meeting is over", async () => {
  expect((await band({}))("band")).toBeNull();
  expect((await band({ ...MISSING, capture: ASKS_TO_SHARE }, CHROME, [filed()]))("band")).toBeNull();
});
