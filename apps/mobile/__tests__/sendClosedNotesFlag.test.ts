/**
 * @jest-environment jsdom
 */

/**
 * SUPA-392: the closed-note background pass must pick up `notes.keep-early-typing` even when the flag answers only
 * after the cold-launch pass has already started.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

let mockFlags: string[] | undefined;
let mockFlagListeners: (() => void)[] = [];
const mockCalls: { drop?: boolean }[] = [];
const mockReleases: (() => void)[] = [];

jest.mock("convex/react", () => {
  const { getFunctionName } = require("convex/server") as typeof import("convex/server");
  const flagsRef = "functions/featureFlags:myFlags";
  const client = {
    query: async () => null,
    watchQuery: (ref: never) => {
      const name = getFunctionName(ref);
      return {
        localQueryResult: () => (name === flagsRef ? mockFlags : undefined),
        onUpdate: (listener: () => void) => {
          if (name !== flagsRef) return () => {};
          mockFlagListeners.push(listener);
          return () => { mockFlagListeners = mockFlagListeners.filter((one) => one !== listener); };
        },
      };
    },
  };
  return {
    useAction: () => () => {},
    useMutation: () => () => {},
    useQuery: (ref: never) => (getFunctionName(ref) === flagsRef ? mockFlags : undefined),
    useQueries: () => ({}),
    useConvex: () => client,
  };
});
jest.mock("../features/agent/useConsoleGrant", () => {
  const grant = async () => "grant";
  return { useConsoleGrant: () => grant };
});
jest.mock("../features/offline/reachability", () => ({
  knownOffline: () => false,
  useReachability: () => "online",
}));
jest.mock("../features/console/collaboration/closedNotes", () => ({
  sendClosedNotes: jest.fn((_store: unknown, deps: { dropEarlyDraftOnRevoked?: boolean }) => {
    mockCalls.push({ drop: deps.dropEarlyDraftOnRevoked });
    return new Promise<void>((resolve) => { mockReleases.push(resolve); });
  }),
}));

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { KEEP_EARLY_TYPING_FLAG } from "../features/console/collaboration/earlyTyping";
import { useSendClosedNotes } from "../features/console/collaboration/useSendClosedNotes";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLElement | null = null;

beforeEach(() => {
  Object.defineProperty(globalThis, "crypto", { value: require("node:crypto").webcrypto, configurable: true });
  mockFlags = undefined;
  mockFlagListeners = [];
  mockCalls.length = 0;
  mockReleases.length = 0;
  try { window.localStorage.clear(); } catch { /* No storage in this environment. */ }
});

afterEach(() => {
  if (root !== null) act(() => root!.unmount());
  root = null;
  host?.remove();
  host = null;
});

function Probe() {
  useSendClosedNotes("https://gateway.example/mcp");
  return null;
}

describe("SUPA-392: closed-note sender reads the early-typing flag", () => {
  test("a cold-launch pass started before the flag answer reruns with the flag once it answers true", async () => {
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => {
      root!.render(createElement(Probe));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockCalls).toEqual([{ drop: false }]);
    await act(async () => {
      mockFlags = [KEEP_EARLY_TYPING_FLAG];
      for (const listener of [...mockFlagListeners]) listener();
      await Promise.resolve();
    });
    expect(mockCalls).toEqual([{ drop: false }]);
    await act(async () => {
      mockReleases.shift()!();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mockCalls).toEqual([{ drop: false }, { drop: true }]);
    await act(async () => {
      mockReleases.shift()!();
      await Promise.resolve();
    });
  });
});
