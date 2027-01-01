/** @jest-environment jsdom */
/** What held the app's one thread, and for how long (`timing/stalls.ts`): a tap drawn late is this, not the network. */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

const mockNoted: { name: string; ms: number; kind: string }[] = [];
let mockClock = 0;
jest.mock("../../features/observability/timing/queue", () => ({
  now: () => mockClock,
  noteTiming: (timing: { name: string; kind: string }, from: number, to: number = mockClock) => void mockNoted.push({ name: timing.name, kind: timing.kind, ms: to - from }),
}));

import { during, STALL_PARTS, watchStalls } from "../../features/observability/timing/stalls";

/** The clock the watcher reads, moved with the timers. */
const pass = (ms: number) => {
  for (let at = 0; at < ms; at += 50) {
    mockClock += 50;
    jest.advanceTimersByTime(50);
  }
};
/** Work that holds the thread: the clock moves and no timer runs. */
const hold = (ms: number) => void (mockClock += ms);

let stop = () => {};
beforeEach(() => {
  jest.useFakeTimers();
  mockNoted.length = 0;
  mockClock = 10_000;
  stop = watchStalls();
});
afterEach(() => {
  stop();
  jest.useRealTimers();
});

describe("a held thread", () => {
  test("an app at rest notes nothing", () => {
    pass(60_000);
    expect(mockNoted).toEqual([]);
  });

  test("is noted with how long it was held and what held it", () => {
    pass(1_000);
    during("list-read", () => hold(4_000));
    pass(1_000);
    expect(mockNoted).toHaveLength(1);
    expect(mockNoted[0]).toMatchObject({ kind: "wait", name: "held-list-read" });
    expect(mockNoted[0]!.ms).toBeGreaterThan(3_500);
    expect(mockNoted[0]!.ms).toBeLessThan(4_500);
  });

  test("names the longest of several parts, and never one from an earlier hold", () => {
    during("tree", () => hold(300));
    during("titles-write", () => hold(900));
    during("search", () => hold(200));
    pass(1_000);
    hold(2_000);
    pass(1_000);
    expect(mockNoted.map((each) => each.name)).toEqual(["held-titles-write", "held-other"]);
  });

  test("a short hold is not noted", () => {
    during("tree", () => hold(100));
    pass(1_000);
    expect(mockNoted).toEqual([]);
  });

  // The gateway drops a name of any other shape (`appTimings.js`), and would do it silently.
  test("every name is one the gateway keeps", () => {
    for (const part of [...STALL_PARTS, "other"]) expect(`held-${part}`).toMatch(/^[a-z][a-z-]{0,47}$/);
  });

  test("the work's own answer and its own failure pass through", () => {
    expect(during("tree", () => 7)).toBe(7);
    expect(() => during("tree", () => { throw new Error("no"); })).toThrow("no");
  });

  test("stopped, it notes nothing more", () => {
    stop();
    hold(5_000);
    pass(1_000);
    expect(mockNoted).toEqual([]);
  });
});
