/**
 * @jest-environment jsdom
 *
 * A workspace with Areas off (Settings › Apps): its Areas folder is ordinary files, the org chart is positions alone and
 * a bot holds no area. While the switch is still being read nothing is drawn that it might take away.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let mockView: unknown;
jest.mock("../../../features/console/ConsoleDataContext", () => ({
  ...(jest.requireActual("../../../features/console/ConsoleDataContext") as object),
  useOptionalConsoleData: () => ({ demo: true, contexts: [], selectedContextId: null, contextPlugins: mockView }),
}));
jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../../../features/console/files/useReadNote", () => ({ useReadNote: () => async () => ({ ok: true, status: 200 }) }));
const mockMint = async () => ({ accessToken: "t" });
jest.mock("../../../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => mockMint }));
const mockPeople = new Map<string, string>();
jest.mock("../../../features/approvals/chart/usePeopleNames", () => ({ usePeopleNames: () => mockPeople }));

import type { ListNote } from "../../../features/console/files/listBlock/model";
import type { FolderListing } from "../../../features/console/files/types";
import { areasOnIn, useAreasOn, WAIT_MS } from "../../../features/console/plugins/areasOn";
import { entry, host, mount, unmountAll, windowOf } from "../../projectPage/fixtures";

const switched = (enabled: boolean) => ({ state: "ready", settingsError: null, plugins: [{ id: "context-app-areas", enabled }] });
const LISTING: FolderListing = { path: "areas", folderDefault: "team", entries: [entry("folder", "areas/finance")], truncated: false, manifestUsable: true };
const NOTES: ListNote[] = [
  { path: "areas/about.md", properties: {} },
  { path: "areas/finance/about.md", properties: { owner: "@nora", metrics: ["Monthly cost, target under $600"] } },
];
const at = (id: string) => document.querySelector(`[data-testid="${id}"]`);

let root: Root | null = null;
beforeEach(() => {
  mockView = switched(true);
  windowOf(1440);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  unmountAll();
});

test("the switch as the app reads it", () => {
  expect(areasOnIn(undefined)).toBe(true);
  expect(areasOnIn({ state: "loading" })).toBe("pending");
  expect(areasOnIn({ state: "failed", reason: "offline" })).toBe(true);
  expect(areasOnIn(switched(true) as never)).toBe(true);
  expect(areasOnIn(switched(false) as never)).toBe(false);
});

test("the Areas folder is drawn as areas when on, and as its files when off", async () => {
  await mount(host([], { notes: NOTES }), LISTING);
  expect(at("area-row-areas/finance")).not.toBeNull();
  unmountAll();
  mockView = switched(false);
  const { container } = await mount(host([], { notes: NOTES }), LISTING);
  expect(at("area-row-areas/finance")).toBeNull();
  expect(at("folder-page-loading")).toBeNull();
  expect(container.textContent).toContain("finance");
});

test("until the switch is read, the folder waits", async () => {
  mockView = { state: "loading" };
  await mount(host([], { notes: NOTES }), LISTING);
  expect(at("folder-page-loading")).not.toBeNull();
  expect(at("area-row-areas/finance")).toBeNull();
});

test("a switch that never arrives, as offline, means on, so a page kept on the device still opens", () => {
  jest.useFakeTimers();
  try {
    mockView = { state: "loading" };
    const Said = () => createElement("i", { "data-testid": "said" }, String(useAreasOn()));
    const box = document.body.appendChild(document.createElement("div"));
    root = createRoot(box);
    act(() => root!.render(createElement(Said)));
    act(() => jest.advanceTimersByTime(WAIT_MS - 1));
    expect(at("said")!.textContent).toBe("pending");
    act(() => jest.advanceTimersByTime(1));
    expect(at("said")!.textContent).toBe("true");
    mockView = switched(false);
    act(() => root!.render(createElement(Said, { key: "again" })));
    expect(at("said")!.textContent).toBe("false");
  } finally {
    jest.useRealTimers();
  }
});
