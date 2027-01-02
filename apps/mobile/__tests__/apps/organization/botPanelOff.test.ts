/**
 * @jest-environment jsdom
 *
 * With Bots off in Settings › Apps, a bot picked from the chart shows its seats and no page of its own.
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, jest, test } from "@jest/globals";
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
import { host } from "../../projectPage/fixtures";

const switched = (enabled: boolean) => ({
  state: "ready" as const, settingsError: null, canManage: true, actions: { setEnabled: () => {} },
  plugins: [{ id: "context-app-bots", name: "Bots", enabled, defaultEnabled: true, tools: [], surfaces: [], offMeans: "" }],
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
