/**
 * @jest-environment jsdom
 */

/**
 * A session ended from another device takes this one to sign-in (`features/auth/EndedSession.tsx`, SUPA-438).
 *
 * Sabotage, each confirmed to fail a case here: sign out on the refusal without asking; take a failed ask for an ended
 * session; ask at once; stop asking after the first answer; go on after the refusal clears.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

const mockSignOut = jest.fn<() => Promise<void>>();
const mockAsk = jest.fn<(url: string, token: string) => Promise<unknown[]>>();
jest.mock("@convex-dev/auth/react", () => {
  const actions = { signOut: () => mockSignOut() };
  return { useAuthActions: () => actions, useAuthToken: () => "this-device" };
});
jest.mock("convex/react", () => ({ useConvex: () => ({ url: "https://example.convex.cloud" }) }));
jest.mock("convex/browser", () => ({
  ConvexHttpClient: class {
    constructor(private url: string, private options: { auth: string }) {}
    query() {
      return mockAsk(this.url, this.options.auth);
    }
  },
}));

import { CLEAR_DEADLINE_MS } from "../features/offline/forget";
import { ASK_AFTER_MS, EndedSession } from "../features/auth/EndedSession";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LIVE = [{ id: "s1", current: true }];
let root: Root;
beforeEach(() => {
  jest.useFakeTimers();
  mockSignOut.mockReset().mockResolvedValue(undefined);
  mockAsk.mockReset().mockResolvedValue([]);
  root = createRoot(document.createElement("div"));
});
afterEach(() => {
  act(() => root.unmount());
  jest.useRealTimers();
});
const draw = (refused: boolean) => act(() => root.render(createElement(EndedSession, { refused })));
const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

describe("a refused session", () => {
  test("that the server says is over is signed out, asked about with this device's own token", async () => {
    draw(true);
    await pass(ASK_AFTER_MS);
    expect(mockAsk).toHaveBeenCalledWith("https://example.convex.cloud", "this-device");
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  test("that is still live stays signed in, and is asked about again", async () => {
    mockAsk.mockResolvedValue(LIVE);
    draw(true);
    await pass(ASK_AFTER_MS);
    expect(mockSignOut).not.toHaveBeenCalled();
    mockAsk.mockResolvedValue([]);
    await pass(ASK_AFTER_MS);
    expect(mockSignOut).toHaveBeenCalledTimes(1);
  });

  test("stays signed in while the server cannot be reached", async () => {
    mockAsk.mockRejectedValue(new Error("offline"));
    draw(true);
    await pass(ASK_AFTER_MS * 5);
    expect(mockAsk.mock.calls.length).toBeGreaterThan(1);
    expect(mockSignOut).not.toHaveBeenCalled();
  });

  test("leaves a sign-out pressed here time to clear the device first", async () => {
    draw(true);
    await pass(CLEAR_DEADLINE_MS);
    expect(mockAsk).not.toHaveBeenCalled();
  });

  test("that clears by itself, as when the app was only signing in, is never asked about", async () => {
    draw(true);
    await pass(ASK_AFTER_MS - 1);
    draw(false);
    await pass(ASK_AFTER_MS * 2);
    expect(mockAsk).not.toHaveBeenCalled();
  });
});

test("nobody is asked about while nothing is refused", async () => {
  draw(false);
  await pass(ASK_AFTER_MS * 2);
  expect(mockAsk).not.toHaveBeenCalled();
});
