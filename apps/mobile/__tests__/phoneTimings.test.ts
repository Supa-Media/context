/** @jest-environment jsdom */
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement, type FunctionComponent } from "react";
import { createRoot } from "react-dom/client";

/**
 * Pages, loading states and sent messages timed in the iPhone and Android apps, where there is no page to read
 * (`features/observability/timing/`, docs/decisions/observability/app-timings.md).
 *
 * Sabotage: draw the first page at once (`starting()` always false), end the launch at a redirect (`sentOn()` always false), drop `changed()` from `useBusyPart`'s cleanup, call `pressed()` for every touch, or drop the `online`
 * check in `sendClock` → a test here fails.
 */
const mockApp = { currentState: "active", heard: (_: string): void => {} };
jest.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: {
    get currentState() {
      return mockApp.currentState;
    },
    addEventListener: (_: string, listener: (state: string) => void) => {
      mockApp.heard = listener;
    },
  },
}));
jest.mock("../features/offline/store", () => {
  const { memoryStore } = jest.requireActual<typeof import("../features/offline/memory")>("../features/offline/memory");
  const store = memoryStore();
  return { openStore: () => store };
});

const prefs = require("../features/observability/preferences") as typeof import("../features/observability/preferences");
const queue = require("../features/observability/timing/queue") as typeof import("../features/observability/timing/queue");
const screens = require("../features/observability/timing/screens") as typeof import("../features/observability/timing/screens");
const { BusyPart, useBusyPart } = require("../features/observability/timing/busy") as typeof import("../features/observability/timing/busy");
const { sendClock } = require("../features/observability/timing/sendClock") as typeof import("../features/observability/timing/sendClock");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  jest.useFakeTimers();
  prefs.resetPreferencesForTests();
  queue.resetTimingsForTests();
  screens.resetScreensForTests();
});
afterEach(() => {
  jest.useRealTimers();
});

const pass = (ms: number) => jest.advanceTimersByTime(ms);
const touch = (from: number, to: number) => {
  screens.TOUCHES.onTouchStartCapture({ nativeEvent: { pageX: 0, pageY: from } });
  screens.TOUCHES.onTouchEndCapture({ nativeEvent: { pageX: 0, pageY: to } });
};
/** Draws something, and returns what takes it off the screen. */
function drawn(what: FunctionComponent): () => void {
  const root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(what)));
  return () => act(() => root.unmount());
}
const loading = (id: string) => drawn(() => createElement(BusyPart, { id }));
const launch = () => {
  screens.pageOpened("/console");
  pass(2000);
  return queue.takeTimings(10);
};

describe("pages and loading states", () => {
  test("the first page is a launch, and the next is timed from the press to its loading state going", () => {
    expect(launch()).toMatchObject([{ kind: "launch", name: "/console", end: "ok" }]);
    touch(0, 0);
    pass(200);
    screens.pageOpened("/note/@nora/projects/secret plan");
    const done = loading("note-loading");
    pass(1000);
    done();
    pass(2000);
    const [timing, ...rest] = queue.takeTimings(10);
    expect(rest).toEqual([]);
    expect(timing).toMatchObject({ kind: "open", name: "/note/:context/:value", end: "ok" });
    expect(timing!.ms).toBe(1200);
    expect(timing!.gap).toBe(1000);
  });

  test("a slow sign-in is part of the first load, through the redirect to the first real page (Forge, Dec 25, 2026)", () => {
    const signingIn = loading("app-starting");
    screens.pageOpened("/");
    pass(3500);
    signingIn();
    screens.pageOpened("/console");
    const inbox = loading("phone-inbox-loading");
    pass(700);
    inbox();
    pass(2000);
    const [timing, ...rest] = queue.takeTimings(10);
    expect(rest).toEqual([]);
    expect(timing).toMatchObject({ kind: "launch", name: "/console", end: "ok", gap: 700 });
    expect(timing!.ms).toBeGreaterThanOrEqual(4200);
    expect(timing!.ms).toBeLessThan(4300);
    expect(jest.getTimerCount()).toBe(0);
  });

  /** Everything timed since the launch: one line for it, and nothing else. */
  const onlyLaunch = (name: string, end: string, from: number) => {
    const [timing, ...rest] = queue.takeTimings(10);
    expect(rest).toEqual([]);
    expect(timing).toMatchObject({ kind: "launch", name, end });
    expect(timing!.ms).toBeGreaterThanOrEqual(from);
    expect(timing!.ms).toBeLessThanOrEqual(from + screens.LOOK_MS);
    return timing!;
  };

  test.each([["at once", 0], ["after waiting for the workspace list", 4000]])(
    "the launch goes on through /console, which draws nothing, sent on %s (Forge, Dec 25, 2026)",
    (_, listed) => {
      const signingIn = loading("app-starting");
      screens.pageOpened("/");
      pass(3500);
      signingIn();
      screens.pageOpened("/console");
      const waiting = listed > 0 ? loading("app-starting") : null;
      pass(listed);
      waiting?.();
      pass(20);
      screens.pageOpened("/console/@nora");
      const inbox = loading("phone-inbox-loading");
      pass(700);
      inbox();
      pass(2000);
      expect(onlyLaunch("/console/:context", "ok", 4220 + listed).gap).toBe(700);
    },
  );

  test("signed out, a launch onto a workspace page ends on the login page", () => {
    const signingIn = loading("app-starting");
    screens.pageOpened("/console/@nora");
    pass(1000);
    touch(0, 0);
    signingIn();
    pass(20);
    screens.pageOpened("/login");
    pass(2000);
    onlyLaunch("/login", "ok", 1020);
  });

  test("a sign-in that takes over a minute is a launch given up on", () => {
    const signingIn = loading("app-starting");
    screens.pageOpened("/");
    pass(61_000);
    onlyLaunch("/", "stopped", 60_000);
    signingIn();
  });

  test("a press that leaves the first page before it has loaded still leaves it", () => {
    screens.pageOpened("/console/@nora");
    const inbox = loading("phone-inbox-loading");
    pass(500);
    touch(0, 0);
    pass(50);
    screens.pageOpened("/tex");
    inbox();
    pass(2000);
    expect(queue.takeTimings(10)).toMatchObject([
      { kind: "launch", name: "/console/:context", end: "left" },
      { kind: "open", name: "/tex", end: "ok" },
    ]);
  });

  test("a launch straight onto a page waits for its gate too, and a tap meanwhile doesn't end it", () => {
    const signingIn = loading("app-starting");
    screens.pageOpened("/note/@nora/a");
    pass(1000);
    touch(0, 0);
    pass(1000);
    signingIn();
    pass(2000);
    const [timing, ...rest] = queue.takeTimings(10);
    expect(rest).toEqual([]);
    expect(timing).toMatchObject({ kind: "launch", name: "/note/:context/:value" });
    expect(timing!.ms).toBeGreaterThanOrEqual(2000);
    expect(timing!.ms).toBeLessThan(2100);
  });

  test("iOS calling the app active as it starts isn't time away; leaving and coming back is", () => {
    mockApp.currentState = "inactive";
    queue.watchHidden();
    const at = queue.now();
    pass(50);
    mockApp.currentState = "active";
    mockApp.heard("active");
    queue.noteTiming({ kind: "wait", name: "more", end: "ok" }, at);
    expect(queue.takeTimings(10)).toHaveLength(1);
    mockApp.heard("background");
    pass(50);
    mockApp.heard("active");
    queue.noteTiming({ kind: "wait", name: "more", end: "ok" }, at);
    expect(queue.takeTimings(10)).toEqual([]);
  });

  test("a page with no loading state is timed to its first drawing", () => {
    launch();
    touch(0, 0);
    pass(300);
    screens.pageOpened("/tex");
    pass(2000);
    expect(queue.takeTimings(10)).toMatchObject([{ kind: "open", name: "/tex", end: "ok", ms: 300 }]);
  });

  test("a wait on the same page counts from the press, and a scroll is not a press", () => {
    launch();
    touch(0, 0);
    pass(300);
    const first = loading("phone-inbox-loading");
    pass(1000);
    first();
    pass(2000);
    const [wait, ...rest] = queue.takeTimings(10);
    expect(rest).toEqual([]);
    expect(wait).toMatchObject({ kind: "wait", name: "phone-inbox-loading", end: "ok" });
    // Known at the next look, up to `LOOK_MS` after it went.
    expect(wait!.ms).toBeGreaterThanOrEqual(1300);
    expect(wait!.ms).toBeLessThanOrEqual(1300 + screens.LOOK_MS);

    touch(0, 200);
    expect(jest.getTimerCount()).toBe(0);
  });

  test("a loading state is known by its listed id or words, and any other is `other`", () => {
    launch();
    touch(0, 0);
    const gone = drawn(() => {
      useBusyPart(null, "Loading this chat");
      useBusyPart("tex-nora-loading");
      return null;
    });
    pass(500);
    gone();
    pass(2000);
    expect(queue.takeTimings(10).map(({ name }) => name)).toEqual(["mail-chat", "other"]);
    expect(jest.getTimerCount()).toBe(0);
  });
});

describe("a message sent in Agent Mail", () => {
  const going = (id: string, more: { problem?: string; landed?: unknown } = {}) => ({ id, problem: null, ...more });

  test("is timed to its place in the thread and to being saved, whichever half is known first", () => {
    const clock = sendClock();
    const at = queue.now();
    pass(40);
    clock.drew([going("m1")]);
    pass(10);
    clock.kept("m1", at, true);
    pass(850);
    clock.drew([going("m1", { landed: {} })]);
    clock.drew([]);
    expect(queue.takeTimings(10)).toEqual([
      { kind: "wait", name: "mail-shown", end: "ok", ms: 40 },
      { kind: "wait", name: "mail-saved", end: "ok", ms: 900 },
    ]);
  });

  test("one the server refuses is a failure, said once", () => {
    const clock = sendClock();
    clock.kept("m1", queue.now(), true);
    clock.drew([going("m1")]);
    pass(500);
    clock.drew([going("m1", { problem: "refused" })]);
    clock.drew([going("m1", { problem: "refused" })]);
    expect(queue.takeTimings(10).map(({ name, end }) => [name, end])).toEqual([["mail-shown", "ok"], ["mail-saved", "failed"]]);
  });

  test("one written offline is timed only to being shown, and one from an earlier visit not at all", () => {
    const clock = sendClock();
    clock.drew([going("old")]);
    clock.kept("m1", queue.now(), false);
    clock.drew([going("old"), going("m1")]);
    pass(90_000);
    clock.drew([going("old", { landed: {} }), going("m1", { landed: {} })]);
    expect(queue.takeTimings(10).map(({ name }) => name)).toEqual(["mail-shown"]);
  });
});

test("performance emits only fixed labels for a tap, return and empty root", () => {
  const { watchPerformance, watchPageRoot } = require("../features/observability/timing/pagePerformance") as typeof import("../features/observability/timing/pagePerformance");
  const stop = watchPerformance();
  const root = document.createElement("div");
  root.dataset.testid = "performance-route";
  const route = createRoot(root);
  act(() => route.render(createElement("div", {}, "Loading")));
  document.body.appendChild(root);
  const leave = watchPageRoot("/note/private");
  screens.pageOpened("/note/private");
  act(() => route.render(createElement("div")));
  pass(1800);
  touch(0, 0);
  pass(40);
  screens.pageOpened("/mail/private");
  pass(1800);
  screens.pageOpened("/note/private");
  pass(1800);
  const waits = queue.takeTimings(20).filter((item) => item.kind === "wait");
  expect(waits).toMatchObject([{ name: "page-root", end: "failed" }, { name: "tap-frame" }, { name: "page-return" }]);
  leave();
  act(() => route.unmount());
  root.remove();
  stop();
});
