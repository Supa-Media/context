/** What the home screen says about the day, with the app closed. */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import type { CalendarEvent } from "../../features/meetings/protocol";
import { widgetCard } from "../../features/meetings/homeWidget/layout";
import { widgetPlan } from "../../features/meetings/homeWidget/plan";

// eslint-disable-next-line @supa-media/no-ungated-native-import, @typescript-eslint/no-require-imports -- the package itself draws here.
const { Voltra, renderWidgetToJson } = require("@use-voltra/ios") as typeof import("@use-voltra/ios");

const NOON = new Date(2027, 0, 4, 12, 0, 0).getTime();
const MIDNIGHT = new Date(2027, 0, 5, 0, 0, 0).getTime();
const HOUR = 3_600_000;
const meeting = (title: string, inHours: number, hours = 1): CalendarEvent => ({ id: title, title, startsAt: new Date(NOON + inHours * HOUR).toISOString(), endsAt: new Date(NOON + (inHours + hours) * HOUR).toISOString(), attendees: [] }) as unknown as CalendarEvent;

describe("the rest of today", () => {
  test("each meeting is next until it starts, then the day is clear, and tomorrow nothing is claimed", () => {
    expect(widgetPlan([meeting("Later", 3), meeting("Soon", 1)], NOON)).toEqual([
      { at: NOON, next: { title: "Soon", startsAt: NOON + HOUR }, known: true },
      { at: NOON + HOUR, next: { title: "Later", startsAt: NOON + 3 * HOUR }, known: true },
      { at: NOON + 3 * HOUR, next: null, known: true },
      { at: MIDNIGHT, next: null, known: false },
    ]);
  });

  test("one that has begun, a whole day, tomorrow's, and one with no time are not next", () => {
    const odd = { ...meeting("Broken", 1), startsAt: "soon" } as CalendarEvent;
    expect(widgetPlan([meeting("Begun", -0.5), meeting("Trip", 1, 24), meeting("Tomorrow", 13), odd], NOON).map((each) => each.next)).toEqual([null, null]);
  });

  test("moments only go forward, when two start together and on a very full day", () => {
    const plan = widgetPlan([meeting("One", 1), meeting("Two", 1), ...Array.from({ length: 90 }, (_, n) => meeting(`n${n}`, 2 + n / 10))], NOON);
    expect(plan[0].next?.title).toBe("One");
    expect(plan.length).toBeLessThanOrEqual(26);
    for (let n = 1; n < plan.length; n += 1) expect(plan[n].at).toBeGreaterThan(plan[n - 1].at);
  });

  test("with a calendar missing, what is known is next and the rest isn't called free", () => {
    expect(widgetPlan([meeting("Soon", 1)], NOON, false).map((each) => [each.next?.title, each.known])).toEqual([["Soon", true], [undefined, false], [undefined, false]]);
    // Yesterday's meetings, still held this morning.
    expect(widgetPlan([meeting("Yesterday", -20)], NOON, false)[0]).toEqual({ at: NOON, next: null, known: false });
  });

  test("nobody signed in: one moment that says nothing of the day", () => {
    expect(widgetPlan(null, NOON)).toEqual([{ at: NOON, next: null, known: false }]);
  });
});

describe("the widget", () => {
  const drawn = (moment: Parameters<typeof widgetCard>[0]) => renderWidgetToJson(widgetCard(moment, Voltra)) as unknown as Record<string, unknown>;
  const next = { at: NOON, next: { title: "Plan *B*", startsAt: NOON + HOUR }, known: true };

  test("is drawn at all four sizes the app was built with", () => {
    const text = JSON.stringify(drawn(next));
    for (const size of ["systemSmall", "systemMedium", "accessoryRectangular", "accessoryCircular"]) expect(text).toContain(size);
  });

  test("names the meeting as it was typed, hidden on a locked phone, and one tap records or writes", () => {
    const text = JSON.stringify(drawn(next));
    expect(text).toContain("Plan \\\\*B\\\\*");
    expect(text).toContain("privacySensitive");
    expect(text).toContain("context://meetings?quickAction=meeting");
    expect(text).toContain("context://console?quickAction=note");
  });

  test("has one place to go in the sizes where iOS ignores a link, and links only in the one that has them", () => {
    const sizes = widgetCard(next, Voltra) as Record<string, never>;
    const only = (size: string) => JSON.stringify(renderWidgetToJson({ [size]: sizes[size] } as never));
    for (const [size, opens] of [["systemSmall", "context://meetings"], ["accessoryRectangular", "context://meetings"], ["accessoryCircular", "context://meetings?quickAction=meeting"]]) {
      expect([size, only(size).match(/context:[^"\\]*/g)]).toEqual([size, [opens]]);
    }
    expect(only("systemMedium").match(/context:[^"\\]*/g)).toHaveLength(3);
  });

  test("says the day is clear only when it is known to be", () => {
    expect(JSON.stringify(drawn({ at: NOON, next: null, known: true }))).toContain("Nothing else today");
    expect(JSON.stringify(drawn({ at: NOON, next: null, known: false }))).not.toContain("today");
  });
});

const mockShown: { date: Date; variants: unknown }[][] = [];
let mockHas = true;
let mockSlow = Promise.resolve();
let mockFails = false;
jest.mock("@use-voltra/ios-client", () => ({ scheduleWidget: (name: string, entries: { date: Date; variants: unknown }[]) => { if (name === "home") mockShown.push(entries); return mockFails ? Promise.reject(new Error("no")) : mockSlow; } }));
jest.mock("../../features/meetings/liveCard/voltraDoor", () => ({ hasVoltra: () => mockHas, voltraDoor: () => null }));

describe("handing it to the iPhone", () => {
  let show: (meetings: readonly CalendarEvent[] | null) => void;
  beforeEach(() => {
    jest.useFakeTimers({ now: NOON });
    mockShown.length = 0;
    mockHas = true;
    mockFails = false;
    mockSlow = Promise.resolve();
    jest.isolateModules(() => { show = require("../../features/meetings/homeWidget/show.native").showOnHomeWidget; });
  });
  afterEach(() => { jest.useRealTimers(); });
  /** Long enough for every write asked for to finish. */
  const written = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };

  test("once for the same day, however often the calendar is read, and again when it changes", async () => {
    show([meeting("Soon", 1)]);
    await written();
    jest.setSystemTime(NOON + 5 * 60_000);
    show([meeting("Soon", 1)]);
    await written();
    expect(mockShown).toHaveLength(1);
    show([meeting("Moved", 2)]);
    await written();
    expect(mockShown).toHaveLength(2);
    jest.setSystemTime(NOON + 2.5 * HOUR);
    show([meeting("Moved", 2)]);
    await written();
    expect(mockShown).toHaveLength(3);
    // One address for the whole widget would win over each size's own.
    for (const entry of mockShown.flat()) expect(entry).not.toHaveProperty("deepLinkUrl");
  });

  test("signing out takes the day away", async () => {
    show([meeting("Soon", 1)]);
    show(null);
    await written();
    expect(mockShown.at(-1)).toHaveLength(1);
    expect(JSON.stringify(mockShown.at(-1)![0].variants)).not.toContain("Soon");
  });

  test("a slow write can't put the day back after signing out", async () => {
    let finish = () => {};
    mockSlow = new Promise<void>((resolve) => { finish = resolve; });
    show([meeting("Soon", 1)]);
    await written();
    show([meeting("Later", 2)]);
    show(null);
    await written();
    expect(mockShown).toHaveLength(1);
    finish();
    await written();
    expect(mockShown).toHaveLength(2);
    expect(JSON.stringify(mockShown.at(-1)![0].variants)).not.toMatch(/Soon|Later/);
  });

  test("a refusal is tried again, and the App Store's app is left alone", async () => {
    mockFails = true;
    show([meeting("Soon", 1)]);
    await written();
    show([meeting("Soon", 1)]);
    await written();
    expect(mockShown).toHaveLength(2);
    mockHas = false;
    expect(() => show([meeting("Other", 1)])).not.toThrow();
    expect(mockShown).toHaveLength(2);
  });
});
