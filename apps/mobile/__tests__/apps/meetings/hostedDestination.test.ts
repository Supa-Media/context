/**
 * @jest-environment jsdom
 */

/**
 * Where a meeting goes when the press doesn't say, which the rebuilt pages leave to the recorder: the person's own
 * Meetings folder whatever they are looking at, and a visitor's own tab (SUPA-543).
 */
import { afterEach, expect, jest, test } from "@jest/globals";

let mockWorkspaces: unknown;
jest.mock("convex/react", () => ({
  ...jest.requireActual<object>("convex/react"),
  useConvex: () => mockClient,
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
  useQueries: () => ({ workspaces: mockWorkspaces }),
  useQuery: () => undefined,
  useAction: () => async () => null,
  useMutation: () => async () => null,
}));
const mockClient = { action: async () => null };
jest.mock("../../../features/meetings/capture", () => ({ ...jest.requireActual<object>("../../../features/meetings/capture"), createRecorderFor: async () => ({}) }));

import { act, createElement as h } from "react";
import { createRoot, type Root } from "react-dom/client";
import { fakeDesktopBridge } from "@context/desktop-bridge/fake";
import { useHomeMeetings } from "../../../features/home/meeting/useHomeMeetings";
import { meetings } from "../../../features/meetings/controller";
import { useMeetingsSetup } from "../../../features/meetings/useMeetings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  jest.restoreAllMocks();
});

async function configured(use: () => unknown) {
  const told = jest.spyOn(meetings, "configure").mockResolvedValue(undefined as never);
  const Page = () => (use(), null);
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(h(Page)));
  expect(told).toHaveBeenCalledTimes(1);
  return told.mock.calls[0]![0];
}
const at = (slug: string, kind: string, role: string) => ({ workspaceId: slug, slug, name: slug, kind, role });

test("somebody signed in keeps it in their own Meetings folder, not a workspace they share", async () => {
  mockWorkspaces = [at("crew", "shared", "owner"), at("harbor", "personal", "owner"), at("friend", "personal", "editor")];
  expect((await configured(() => useMeetingsSetup())).defaultDestination?.()).toEqual({ kind: "personalInbox", contextSlug: "harbor", folder: "meetings" });
});

test("a visitor keeps it in their tab", async () => {
  expect((await configured(() => useHomeMeetings(() => true))).defaultDestination?.()).toMatchObject({ kind: "personalInbox", folder: "meetings" });
});

test("finished meetings leave a browser, and never the desktop app's window or a visitor's tab", async () => {
  mockWorkspaces = [at("harbor", "personal", "owner")];
  const inBrowser = await configured(() => useMeetingsSetup());
  expect(inBrowser.letsGo?.full()).toBe(false);
  localStorage.setItem("anything", "x".repeat(4_300_000));
  expect(inBrowser.letsGo?.full()).toBe(true);
  localStorage.clear();
  jest.restoreAllMocks();
  (window as { desktop?: unknown }).desktop = fakeDesktopBridge().bridge;
  try {
    expect((await configured(() => useMeetingsSetup())).letsGo).toBeUndefined();
  } finally {
    delete (window as { desktop?: unknown }).desktop;
  }
  jest.restoreAllMocks();
  expect((await configured(() => useHomeMeetings(() => true))).letsGo).toBeUndefined();
});
