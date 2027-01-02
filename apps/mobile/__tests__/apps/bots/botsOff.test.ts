/**
 * @jest-environment jsdom
 *
 * Bots turned off in Settings › Apps (`features/console/plugins/botsOn.ts`): its page goes and its folder is ordinary
 * files, each bot's folder too. On until the switches are read.
 *
 * Sabotage, confirmed: the folder page not asking the switch fails the second test here.
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, jest, test } from "@jest/globals";
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("convex/react", () => ({
  useQuery: () => [], useAction: () => async () => ({ ok: true, status: 200 }), useMutation: () => async () => null,
  useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../../../features/console/files/useReadNote", () => ({ useReadNote: () => async () => null }));
jest.mock("../../../features/agent/useConsoleGrant", () => ({ useConsoleGrant: () => async () => { throw new Error("No fixture gateway session"); } }));
jest.mock("expo-router", () => ({ useGlobalSearchParams: () => ({}) }));
let mockView: unknown;
jest.mock("../../../features/console/plugins/botsOn", () => {
  const real = jest.requireActual("../../../features/console/plugins/botsOn") as { botsOnIn: (view: unknown) => boolean };
  return { ...real, useBotsOn: () => real.botsOnIn(mockView) };
});
import { OrgSidePanelView } from "../../../../../packages/organization/screens/page/OrgSidePanel";
import { entry, host, mount, unmountAll, windowOf, all } from "../../projectPage/fixtures";
import { appViews } from "../../../features/console/plugins/appViews";
import { botsOnIn } from "../../../features/console/plugins/botsOn";
import type { FolderListing } from "../../../features/console/files/types";

const switched = (enabled: boolean) => ({
  state: "ready" as const, settingsError: null, canManage: true, actions: { setEnabled: () => {} },
  plugins: [{ id: "context-app-bots", name: "Bots", enabled, defaultEnabled: true, tools: [], surfaces: [], offMeans: "" }],
});
const listing = (path: string, child: string): FolderListing => ({ path, entries: [entry("folder", `${path}/${child}`)], folderDefault: "team", truncated: false, manifestUsable: true });

afterEach(() => void act(() => unmountAll()));

test("it is on until the switches are read, and where they can't be", () => {
  expect([undefined, { state: "loading" }, { state: "failed", reason: "offline" }, switched(true), switched(false)].map((view) => botsOnIn(view as never))).toEqual([true, true, true, true, false]);
});

test("its page is drawn while it is on, and its folder is ordinary files while it is off", async () => {
  windowOf(1440);
  const queryNotes = jest.fn(async () => ({ kind: "noteQuery" as const, rows: [], nextCursor: null }));
  const page = host([], { files: [], notes: [], reads: [] });
  const live = { ...page, botsByOwner: true, botOwnerHandle: "nora", source: { ...page.source, loadFront: async () => [], queryNotes }, tasks: { ...page.tasks!, io: { ...page.tasks!.io, makeFolder: async () => {} } } };
  const shown = async (enabled: boolean) => {
    mockView = switched(enabled);
    await mount(live as never, listing("bots", "nora"));
    const drawn = all("bots-create").length;
    act(() => unmountAll());
    return drawn;
  };
  expect([await shown(true), await shown(false), await shown(true)]).toEqual([1, 0, 1]);
});

test("a bot picked from the chart shows its seats and no page of its own while it is off", () => {
  const io = { data: { chart: { positions: [{ id: "pos-1", title: "Writer", parent: null, actor: "wren", kind: "bot", areas: [] }], links: [], hold: [] }, cards: { wren: "bots/nora/wren/about.md" } }, card: null, error: "", busy: false, owner: false, reload: async () => {}, moveSeat: async () => {}, setPower: async () => {}, setCardFields: async () => {} };
  const shown = (enabled: boolean) => {
    mockView = switched(enabled);
    const at = document.body.appendChild(document.createElement("div"));
    const root = createRoot(at);
    act(() => root.render(createElement(OrgSidePanelView, { selection: { kind: "actor", id: "@wren" }, snapshot: null, people: new Map(), host: host([], { files: [], notes: [], reads: [] }), onPick: () => {}, onSelect: () => {}, onClose: () => {}, io } as never)));
    const drawn = at.querySelectorAll('[data-testid="org-panel-close"]').length === 0;
    act(() => root.unmount());
    at.remove();
    return drawn;
  };
  expect([shown(true), shown(false)]).toEqual([true, false]);
});

test("the Apps page has a row for it, which says what stops and what stays", () => {
  const row = appViews.settings.find(({ id }) => id === "context-app-bots" || id === "app-bots")!;
  expect(row.defaultEnabled).toBe(true);
  expect(row.offMeans).toMatch(/Every bot is paused.*Nothing is deleted/);
});
