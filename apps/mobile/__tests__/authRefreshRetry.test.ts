/**
 * @jest-environment jsdom
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The dist file on purpose, like `authTokenReuse.test.ts`: this pins
// `patches/@convex-dev__auth.patch`.
import { AuthProvider, useAuth } from "../node_modules/@convex-dev/auth/dist/react/client.js";

/**
 * The app that stayed "Offline" with the network back, pinned.
 *
 * When the server says a sign-in has expired, Convex stops its socket, asks
 * `fetchAccessToken` for a new token and starts the socket again with it. A
 * refresh that *threw*, because the network was away for those few seconds,
 * left the socket stopped for good: its `online` listener goes with it, so
 * only a relaunch reconnected. A failed request says nothing about the
 * session, so the fetch now waits for the network and asks again. Only the
 * server's own "no tokens" ends a session.
 */

const JWT_KEY = "__convexAuthJWT_test";
const REFRESH_KEY = "__convexAuthRefreshToken_test";
const EXPIRED = "header.eyJleHAiOjF9.signature";

type Answer = { tokens: { token: string; refreshToken: string } | null };
type FetchAccessToken = (args: { forceRefreshToken: boolean }) => Promise<string | null>;

/** The sign-in of the test that is running, so one still waiting can be ended. */
let current: Map<string, string> | null = null;

async function mountAuth(refresh: () => Promise<Answer>) {
  const data = new Map([
    [JWT_KEY, EXPIRED],
    [REFRESH_KEY, "rt-parent"],
  ]);
  current = data;
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  const call = jest.fn(refresh);
  const client = { authenticatedCall: async () => ({}), unauthenticatedCall: call, verbose: false };
  const grabbed: { fetch?: FetchAccessToken } = {};
  function Grab() {
    grabbed.fetch = (useAuth() as { fetchAccessToken: FetchAccessToken }).fetchAccessToken;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const props = { client, storage, storageNamespace: "test", replaceURL: async () => {} };
  await act(async () => {
    root.render(createElement(AuthProvider as never, props as never, createElement(Grab)));
  });
  const outcome: { settled: boolean; token?: string | null; error?: unknown } = { settled: false };
  const start = () =>
    act(async () => {
      grabbed.fetch!({ forceRefreshToken: true }).then(
        (token) => Object.assign(outcome, { settled: true, token }),
        (error: unknown) => Object.assign(outcome, { settled: true, error }),
      );
    });
  return { data, call, outcome, start };
}

const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const fresh: Answer = { tokens: { token: "fresh", refreshToken: "rt-child" } };

beforeEach(() => void jest.useFakeTimers());
afterEach(async () => {
  // Refreshes take turns across the page, so one left waiting would hold the next test's.
  current?.delete(REFRESH_KEY);
  await pass(20_000);
  jest.useRealTimers();
});

describe("a refresh the network lost", () => {
  // Chrome's words, and two of WebKit's that the library's own retry does not know.
  test.each(["Failed to fetch", "Load failed", "The network connection was lost."])(
    "%s: waits, then answers with the new token by itself",
    async (words) => {
      let away = true;
      const auth = await mountAuth(async () => {
        if (away) throw new TypeError(words);
        return fresh;
      });
      await auth.start();
      await pass(60_000);
      expect(auth.outcome.settled).toBe(false);
      expect(auth.data.get(REFRESH_KEY)).toBe("rt-parent");

      away = false;
      await pass(16_000);
      expect(auth.outcome).toEqual({ settled: true, token: "fresh" });
      expect(auth.data.get(REFRESH_KEY)).toBe("rt-child");
    },
  );

  test("asks again the moment the network is back, not at the end of the wait", async () => {
    let away = true;
    const auth = await mountAuth(async () => {
      if (away) throw new TypeError("Failed to fetch");
      return fresh;
    });
    await auth.start();
    await pass(60_000);
    away = false;
    await act(async () => void window.dispatchEvent(new Event("online")));
    await pass(0);
    expect(auth.outcome).toEqual({ settled: true, token: "fresh" });
  });

  test("does not hammer the server while it waits", async () => {
    const auth = await mountAuth(async () => {
      throw new TypeError("Failed to fetch");
    });
    await auth.start();
    await pass(10 * 60_000);
    expect(auth.call.mock.calls.length).toBeLessThan(90);
  });

  test("does not hold a page being closed or reloaded while it waits", async () => {
    const auth = await mountAuth(async () => {
      throw new TypeError("The network connection was lost.");
    });
    await auth.start();
    await pass(1_000);
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
  });

  test("stops when the sign-in it was refreshing is gone", async () => {
    const auth = await mountAuth(async () => {
      throw new TypeError("Failed to fetch");
    });
    await auth.start();
    await pass(5_000);
    auth.data.delete(REFRESH_KEY);
    await pass(16_000);
    const asked = auth.call.mock.calls.length;
    expect(auth.outcome.settled).toBe(true);
    await pass(60_000);
    expect(auth.call.mock.calls.length).toBe(asked);
  });
});

test("the server refusing the refresh still signs out at once", async () => {
  const auth = await mountAuth(async () => ({ tokens: null }));
  await auth.start();
  await pass(0);
  expect(auth.outcome).toEqual({ settled: true, token: null });
  expect(auth.data.has(REFRESH_KEY)).toBe(false);
  expect(auth.call).toHaveBeenCalledTimes(1);
});

test("a new token that could not be saved is used, and the spent refresh token is not offered again", async () => {
  const auth = await mountAuth(async () => fresh);
  auth.data.set = () => {
    throw new Error("QuotaExceededError");
  };
  await auth.start();
  await pass(60_000);
  expect(auth.outcome).toEqual({ settled: true, token: "fresh" });
  expect(auth.call).toHaveBeenCalledTimes(1);
});
