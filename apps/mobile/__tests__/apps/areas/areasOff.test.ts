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
jest.mock("../../../../../packages/organization/screens/office/useOrgLiveIO", () => ({ useOrgLiveIO: () => undefined }));
const mockPeople = new Map<string, string>();
jest.mock("../../../../../packages/organization/screens/page/peopleNames", () => ({ usePeopleNames: () => mockPeople }));
const POSITIONS = [
  { id: "pos-1", title: "Company lead", kind: "human", actor: "ada", parent: null, areas: [] },
  { id: "pos-2", title: "CTO", kind: "bot", actor: "bo", parent: "pos-1", areas: ["finance"], noteWritable: true },
];
const mockAnswer = { version: 1, areasRoot: "areas", chart: { positions: POSITIONS, links: [], rules: [], authorizedHumans: {} } };
jest.mock("../../../../../packages/organization/screens/settings/projectAuthority", () => ({ ...(jest.requireActual("../../../../../packages/organization/screens/settings/projectAuthority") as object), requestAuthority: async () => mockAnswer }));

import type { ListNote } from "../../../features/console/files/listBlock/model";
import type { FolderListing } from "../../../features/console/files/types";
import { problemWith } from "../../../../../packages/organization/screens/app/edits";
import { menuActs } from "../../../../../packages/organization/screens/app/panel/menuActs";
import { useOrgData, type OrgData } from "../../../../../packages/organization/screens/app/useOrgData";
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
  expect(at("areas-waiting")).toBeNull();
  expect(container.textContent).toContain("finance");
});

test("until the switch is read, the folder waits", async () => {
  mockView = { state: "loading" };
  await mount(host([], { notes: NOTES }), LISTING);
  expect(at("areas-waiting")).not.toBeNull();
  expect(at("area-row-areas/finance")).toBeNull();
});

async function org(): Promise<{ data: OrgData; loads: string[] }> {
  let last: OrgData | null = null;
  const loads: string[] = [];
  const source = { load: async () => null, loadAbouts: async (folder: string) => (loads.push(folder), { complete: true, notes: NOTES.map((note) => ({ ...note, name: "about.md", lede: "" })) }) };
  const given = { source } as never;
  function Probe() {
    last = useOrgData({ id: "w", slug: "team" }, given, undefined);
    return null;
  }
  root = createRoot(document.createElement("div"));
  await act(async () => root!.render(createElement(Probe)));
  await act(async () => void (await new Promise((done) => setTimeout(done, 20))));
  return { data: last!, loads };
}

test("the org chart has positions alone when off, and reads no area", async () => {
  mockView = switched(false);
  const { data, loads } = await org();
  if (data.read.kind !== "ready") throw new Error(data.read.kind);
  expect(data.read.model.seats.map((seat) => seat.id)).toEqual(["pos-1", "pos-2"]);
  expect(data.read.model.areas).toEqual([]);
  // One that holds an area can still be removed.
  expect(problemWith(data.read.model, { kind: "seat.remove", id: "pos-2" })).toBeNull();
  expect([data.areasOn, data.areasFailed, loads]).toEqual([false, false, []]);
});

test("on, it draws them; until the switch is read it draws nothing", async () => {
  const { data } = await org();
  if (data.read.kind !== "ready") throw new Error(data.read.kind);
  expect(data.read.model.areas.map((area) => area.id)).toEqual(["areas/finance"]);
  act(() => root!.unmount());
  mockView = { state: "loading" };
  expect((await org()).data.read.kind).toBe("loading");
});

test("a new area is not offered when off", async () => {
  mockView = switched(false);
  const { data } = await org();
  if (data.read.kind !== "ready") throw new Error(data.read.kind);
  const ids = (areas: boolean, subject: Parameters<typeof menuActs>[1]) => menuActs((data.read as { model: Parameters<typeof menuActs>[0] }).model, subject, areas).map((each) => each.id);
  expect(ids(true, { kind: "add" })).toEqual(["newSeat", "newArea"]);
  expect(ids(false, { kind: "add" })).toEqual(["newSeat"]);
  expect(ids(true, { kind: "seat", id: "pos-2" })).toContain("area");
  expect(ids(false, { kind: "seat", id: "pos-2" })).not.toContain("area");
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
