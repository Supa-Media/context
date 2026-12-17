/**
 * @jest-environment jsdom
 */

import { describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The chaos score is switched off (Dev2, 2026-12-16): every open tab rescored the whole workspace on open and 1.5 s
 * after each change, most of a busy workspace's tree reads. Off, the console asks nothing and hands no score down.
 *
 * Sabotage: setting `CHAOS_SCORE_ON` to true fails both cases.
 */

const asked: unknown[] = [];
const mockAction = (args: unknown) => {
  asked.push(args);
  return Promise.resolve(null);
};
jest.mock("convex/react", () => ({ useAction: () => mockAction }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useChaosScore, CHAOS_SCORE_ON } = require("../features/chaos/useChaosScore") as typeof import("../features/chaos/useChaosScore");

describe("the chaos score, switched off", () => {
  test("is off", () => {
    expect(CHAOS_SCORE_ON).toBe(false);
  });

  test("asks nothing on the way in or after a change, and hands no score down", () => {
    jest.useFakeTimers();
    const seen: unknown[] = [];
    function Probe({ listings }: { listings: Record<string, never> }) {
      seen.push(useChaosScore({ workspaceId: "w1" as never, listings }));
      return null;
    }
    const container = document.createElement("div");
    const root = createRoot(container);
    act(() => root.render(createElement(Probe, { listings: {} })));
    act(() => root.render(createElement(Probe, { listings: { a: { entries: [{ path: "a/x.md" }] } as never } })));
    act(() => {
      jest.advanceTimersByTime(5_000);
    });
    act(() => root.unmount());
    jest.useRealTimers();
    expect(asked).toEqual([]);
    expect(seen.every((value) => value === undefined)).toBe(true);
  });
});
