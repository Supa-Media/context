/**
 * @jest-environment jsdom
 */

/**
 * A SHORT LINK'S SLUG IS NOT THE NOTE IT ASKS FOR (off-convex bug 1).
 *
 * `/@nora/intake` is served by `app/[handle]/[...<name>].tsx`, which hands the
 * catch-all to `HandleSite`; a one-segment address the server knows as a
 * legacy short link renders `ShareScreen` for it. `ShareScreen` reads the
 * in-share `?path=` (a note inside a folder link) from the same
 * `useLocalSearchParams()`. While the catch-all was named `path`, the slug
 * itself arrived there as `["intake"]`, so every bare short link asked the
 * server for a note called `intake` inside the share and got the refusal.
 *
 * The fix is the name: the catch-all is `segments`, so `path` is only ever the
 * query. This replays both addresses with params built from the route file
 * actually on disk, the way expo-router builds them, and mounts the real
 * `ShareScreen`, so renaming the file back reproduces the bug here.
 */

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

let mockParams: Record<string, string | string[]> = {};
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  Redirect: () => null,
  Link: () => null,
}));

/** What the screen asked the gateway to open. */
const mockCalls: unknown[] = [];
jest.mock("@context/convex/_generated/api", () => {
  const anyRef: unknown = new Proxy({}, { get: () => anyRef });
  return { api: anyRef, internal: anyRef };
});
jest.mock("convex/react", () => ({
  useConvex: () => undefined,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: false }),
  useQuery: () => undefined,
  useQueries: () => ({}),
  useMutation: () => async () => null,
  useAction: () => async () => null,
}));
jest.mock("@convex-dev/auth/react", () => ({ useAuthToken: () => null }));
globalThis.fetch = (async (_url: string, init: { body: string }) => {
  mockCalls.push(JSON.parse(init.body));
  return new Promise(() => {});
}) as never;

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, type FC } from "react";
import { createRoot } from "react-dom/client";
import { ShareScreen } from "../features/share/ShareScreen";

const HANDLE_DIR = join(__dirname, "..", "app", "[handle]");

/** The catch-all's param name, read off the route file that serves `/@handle/...`. */
function catchAllName(): string {
  const files = readdirSync(HANDLE_DIR).filter((name) => /^\[\.\.\.[A-Za-z0-9_]+\]\.tsx$/.test(name));
  expect(files).toHaveLength(1);
  return files[0]!.slice(4, -5);
}

/** What expo-router hands `useLocalSearchParams()` for `/@handle/<segments>?<query>`. */
function paramsFor(handle: string, segments: string[], query: Record<string, string> = {}) {
  return { ...query, handle, [catchAllName()]: segments };
}

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
});
beforeEach(() => {
  mockCalls.length = 0;
  mockParams = {};
});

async function open(params: Record<string, string | string[]>, slug: string) {
  mockParams = params;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  await act(async () => {
    root.render(createElement(ShareScreen as FC<{ shortLink: { handle: string; slug: string } }>, { shortLink: { handle: "nora", slug } }));
  });
}

describe("a short link opened at /@handle/<slug>", () => {
  test("the route's catch-all is not named after the in-share ?path=", () => {
    expect(catchAllName()).not.toBe("path");
  });

  test("a bare short link asks for the share's own note, with no path", async () => {
    await open(paramsFor("@nora", ["intake"]), "intake");
    expect(mockCalls).toEqual([{ handle: "nora", slug: "intake" }]);
  });

  test("?path= inside a folder short link is still passed through", async () => {
    await open(paramsFor("@nora", ["intake"], { path: "1-projects/intake/rates.md" }), "intake");
    expect(mockCalls).toEqual([
      { handle: "nora", slug: "intake", path: "1-projects/intake/rates.md" },
    ]);
  });
});
