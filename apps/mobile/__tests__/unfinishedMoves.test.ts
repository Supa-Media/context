/** @jest-environment jsdom */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { ContextMoveProgress } from "../features/console/files/browser";
import { RESUME_WAITS_MS, useUnfinishedMoves } from "../features/console/files/fileBrowser/useUnfinishedMoves";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** A move that stopped is taken up again by the app, and only one it can't finish asks for the person (Dev2, 2026-12-30). */

type Deps = Parameters<typeof useUnfinishedMoves>[0];
let deps: Deps;
let stuck: readonly ContextMoveProgress[];
let render: (over?: Partial<Deps>) => void;
let unmount: () => void;
let resumed: string[];
let answer: () => Promise<unknown>;

const move = (over: Partial<ContextMoveProgress> = {}): ContextMoveProgress =>
  ({ id: "m1", from: "acme", to: "acme", destination: "@work", status: "failed", objects: 12, skipped: [], resumable: true, ...over });
const wait = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
const visible = (state: "visible" | "hidden") => act(() => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
});

beforeEach(() => {
  jest.useFakeTimers();
  resumed = [];
  answer = async () => { throw new Error("offline"); };
  deps = {
    contextMoves: [move()],
    dismissContextMove: jest.fn(),
    resumeContextMove: jest.fn(),
    quietLine: jest.fn<Deps["quietLine"]>(() => "line"),
    resumeContextMoveAction: (async ({ moveId }: { moveId: string }) => { resumed.push(moveId); return answer(); }) as never,
    offline: { reachability: "online" } as Deps["offline"],
    said: null,
    toasts: [],
    workspaceId: "w1" as Deps["workspaceId"],
  };
  const container = document.createElement("div");
  const root = createRoot(container);
  function Probe() { stuck = useUnfinishedMoves(deps); return null; }
  render = (over = {}) => { deps = { ...deps, ...over }; act(() => root.render(createElement(Probe))); };
  unmount = () => act(() => root.unmount());
});
afterEach(() => { unmount(); visible("visible"); jest.useRealTimers(); });

test("is taken up again by itself, and asks only once every try has failed", async () => {
  render();
  for (const [tries, ms] of RESUME_WAITS_MS.entries()) {
    expect(resumed).toHaveLength(tries);
    expect(stuck).toEqual([]);
    await wait(ms);
  }
  expect(resumed).toHaveLength(RESUME_WAITS_MS.length);
  expect(stuck).toMatchObject([{ id: "m1" }]);
  await wait(600_000);
  expect(resumed).toHaveLength(RESUME_WAITS_MS.length);
  expect(deps.quietLine).not.toHaveBeenCalled();
});

test("one a co-owner started, or that lost its access, waits for a press", async () => {
  render({ contextMoves: [move({ resumable: false })] });
  expect(stuck).toMatchObject([{ id: "m1" }]);
  await wait(600_000);
  expect(resumed).toEqual([]);
});

test("goes quiet once it is moving again", async () => {
  answer = async () => ({});
  render();
  await wait(RESUME_WAITS_MS[0]);
  render({ contextMoves: [move({ status: "moving" })] });
  render({ contextMoves: [move({ status: "complete", objects: 40 })] });
  await wait(600_000);
  expect(resumed).toEqual(["m1"]);
  expect(stuck).toEqual([]);
});

test("typing, which draws the same list again, does not put the wait off", async () => {
  render();
  for (let ms = 0; ms < RESUME_WAITS_MS[0]; ms += 1_000) {
    await wait(1_000);
    render({ contextMoves: [move()] });
  }
  expect(resumed).toEqual(["m1"]);
});

test("one that stops again before it is seen to move is still tried again, and then asked for", async () => {
  answer = async () => ({});
  render();
  await wait(600_000);
  for (let at = 0; at < 3; at += 1) await wait(200_000);
  expect(resumed).toHaveLength(RESUME_WAITS_MS.length);
  expect(stuck).toMatchObject([{ id: "m1" }]);
});

test("waits for a connection", async () => {
  render({ offline: { reachability: "offline" } as Deps["offline"] });
  await wait(600_000);
  expect(resumed).toEqual([]);
  render({ offline: { reachability: "online" } as Deps["offline"] });
  await wait(RESUME_WAITS_MS[0]);
  expect(resumed).toEqual(["m1"]);
});

test("one that carried nothing is said once, to somebody looking, when the line is free", async () => {
  visible("hidden");
  render({ contextMoves: [move({ objects: 0 })], toasts: [{ id: "a", message: "Copied" }] });
  expect(deps.quietLine).not.toHaveBeenCalled();
  visible("visible");
  expect(deps.quietLine).not.toHaveBeenCalled();
  render({ toasts: [] });
  render({ contextMoves: [move({ objects: 0 })] });
  expect(deps.quietLine).toHaveBeenCalledTimes(1);
  expect(deps.quietLine).toHaveBeenCalledWith(expect.objectContaining({ message: "Couldn't move acme to @work", action: "Try again" }));
  expect(deps.dismissContextMove).toHaveBeenCalledWith("m1");
  await wait(600_000);
  expect(resumed).toEqual([]);
});
