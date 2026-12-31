/**
 * @jest-environment jsdom
 */

/**
 * What a meeting puts over every other page, asked for by name: the pill while one records, the notice when one did not
 * save, and the card for the next. `rebuilt.test.ts` holds how they look (SUPA-543).
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

jest.mock("expo-router", () => ({ useFocusEffect: () => {}, useRouter: () => ({ push: () => {} }), useLocalSearchParams: () => ({}), useGlobalSearchParams: () => ({}), usePathname: () => "/" }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

import { act, createElement as h, Fragment, useState, type ReactElement } from "react";
import { NextMeetingCard, NotSavedNotice, RecordingPill } from "@context/meetings/screens";
import { publishRecorderSplit } from "../../../features/meetings/capture";
import { meetings } from "../../../features/meetings/controller";
import { meetingsApp } from "../../../features/meetings/meetingsApp";
import { hearSound } from "../../../features/meetings/screensHost";
import { close, draw } from "./draw";
import { device, ID, NOW, over, planned, record } from "./madeUp";

const nothing = () => {};
const OTHER = "mtg_3333333333333333333";
const did: unknown[] = [];
const does = (name: string) => async (id: string) => (did.push([name, id]), { ok: true as const });
const app = { state: meetingsApp.state, actions: { ...meetingsApp.actions, retry: does("retry"), dismissNotice: (id: string) => void did.push(["closed", id]) } };
const open = (element: ReactElement, on = device(), press: string[] = []) => draw({ screen: "", widths: [], draw: () => element, states: [] }, { name: "", device: on, press, says: [] }, "computer");
const named = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`);

beforeEach(() => {
  did.length = 0;
  jest.useFakeTimers({ now: NOW });
});
afterEach(() => {
  close();
  jest.useRealTimers();
});

const pill = (place: "bar" | "floating" | "tight") => h(RecordingPill, { app, hear: hearSound, place, onOpen: ({ id }) => void did.push(id) });

test("the pill is up while a meeting records, whatever page is up, and leads back to it", async () => {
  const { box } = await open(pill("bar"));
  expect(box.textContent).toBe("");
  act(() => void meetings.set(device([record({ state: "recording" })])));
  expect(box.textContent).toBe("18:00Recording");
  act(() => named("recording-pill")!.click());
  expect(did).toEqual([ID]);
  act(() => void meetings.set(device([over("finalizing")])));
  expect(box.textContent).toBe("");
});

test.each<["bar" | "floating" | "tight", string]>([["bar", "1:01:01Recording"], ["floating", "1:01:01"], ["tight", "1:01:01"]])("past an hour, %s says %s", async (place, says) => {
  expect((await open(pill(place), device([record({ state: "recording", recordedMs: 3_661_000 })]))).box.textContent).toBe(says);
});

test("two clocks opened at different moments say the same second, and go on", async () => {
  const clocks = () => [...document.body.querySelectorAll('[data-testid="recording-pill-clock"]')].map((each) => each.textContent);
  const Second = () => {
    const [up, setUp] = useState(false);
    later = () => setUp(true);
    return h(Fragment, null, pill("bar"), up ? pill("bar") : null);
  };
  let later = nothing;
  await open(h(Second), device([record({ state: "recording" }, { runningSince: new Date(NOW).toISOString() })]));
  act(() => void jest.advanceTimersByTime(700));
  act(later);
  expect(clocks()).toEqual(["18:00", "18:00"]);
  act(() => void jest.advanceTimersByTime(300));
  expect(clocks()).toEqual(["18:01", "18:01"]);
  act(() => void jest.advanceTimersByTime(4_000));
  expect(clocks()).toEqual(["18:05", "18:05"]);
});

test("typed notes say nothing of sound waiting to be sent", async () => {
  const says = async (more: object) => {
    await open(pill("bar"), device([record({ state: "recording", transcription: "cloud" } as never)], { audio: { [ID]: { waiting: 3, kept: 3 } } as never, ...more }));
    return named("recording-pill")!.getAttribute("aria-label");
  };
  expect(await says({})).toContain("3 pieces of audio waiting");
  expect(await says({ typedOnly: true })).toBe("Crew meeting, typed notes, 18:00. Open the meeting.");
  expect(await says({ captureError: "The microphone stopped." })).not.toContain("waiting");
});

test("with no room, the pill says the time and still says the rest aloud", async () => {
  expect((await open(pill("tight"), device([record({ state: "paused" })]))).box.textContent).toBe("18:00");
  expect(named("recording-pill")!.getAttribute("aria-label")).toBe("Crew meeting, paused, 18:00. Open the meeting.");
});

test("the pill's meter moves while it records and lies flat while it is held", async () => {
  const heights = () => [...named("recording-pill")!.querySelectorAll<HTMLElement>('[aria-hidden="true"] > div')].map((bar) => bar.style.height);
  await open(pill("bar"), device([record({ state: "recording" })]));
  act(() => publishRecorderSplit({ you: 0, call: 0 }));
  const quiet = heights();
  act(() => publishRecorderSplit({ you: 1, call: 0 }));
  expect(heights()).not.toEqual(quiet);
  await open(pill("bar"), device([record({ state: "paused" })]));
  act(() => publishRecorderSplit({ you: 1, call: 0 }));
  expect(new Set(heights())).toEqual(new Set(["2px"]));
});

const notice = (showing: string | null = null, more: object = {}) => h(NotSavedNotice, { app: { ...app, ...more }, showing, onOpen: (id: string) => void did.push(["open", id]) });
const stuck = device([over("failed"), over("failed", { id: OTHER })]);

test("the notice opens the meeting, tries again, and closes every one it names", async () => {
  await open(notice(), stuck, ["stranded-bar-open", "stranded-bar-retry", "stranded-bar-dismiss"]);
  expect(did).toEqual([["open", ID], ["retry", ID], ["closed", ID], ["closed", OTHER]]);
});

test("the notice is not over the page of the meeting it is about", async () => {
  expect((await open(notice(ID), stuck)).box.textContent).toBe("");
  expect((await open(notice(OTHER), stuck)).box.textContent).toContain("Crew meeting +1");
});

test("a meeting whose note is written is not called unsaved", async () => {
  await open(notice(), stuck);
  const saved = [{ ...meetingsApp.state.unsaved()[0]!, phase: "saved" as const }];
  const { box } = await open(notice(null, { state: { ...meetingsApp.state, unsaved: () => saved } }), stuck);
  expect(box.textContent).toContain("not all saved");
});

const card = (more: object = {}) => h(NextMeetingCard, { app, today: [planned("soon", "Yard call", 1)], hidden: false, onJoin: ({ id }) => void did.push(["join", id]), onUp: (up: boolean) => void did.push(up), ...more });

test("the next meeting's card lights the key it points at, and joins", async () => {
  await open(card(), device(), ["next-up-join"]);
  expect(did).toEqual([true, ["join", "soon"]]);
  act(() => void meetings.set(device([record({ state: "recording" })])));
  expect(named("next-up")).toBeNull();
  expect(did.at(-1)).toBe(false);
});

test("the card comes two minutes before a meeting, and not while it is hidden", async () => {
  const { box } = await open(card({ today: [planned("later", "Yard call", 3)] }));
  expect(box.textContent).toBe("");
  act(() => void jest.advanceTimersByTime(60_000));
  expect(box.textContent).toContain("Starts in 2 min");
  expect((await open(card({ hidden: true }))).box.textContent).toBe("");
});

test("Not now is for that meeting alone, wherever the card is drawn next", async () => {
  const today = [planned("first", "Yard call", 1), planned("second", "Boat rota", 2)];
  const { box } = await open(card({ today }), device(), ["next-up-dismiss"]);
  expect(box.textContent).toContain("Boat rota");
  expect(did).toEqual([true]);
  expect((await open(card({ today }))).box.textContent).toContain("Boat rota");
});
