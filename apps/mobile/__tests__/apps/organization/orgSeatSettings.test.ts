/**
 * @jest-environment jsdom
 */
/**
 * The org page opens the seat settings panel (Supa HQ, Dev2 2026-12-16): pressing a seat on the chart opens it
 * beside the page, for that seat; Close shuts it. Fake names only.
 *
 * SABOTAGE: drop the chart's `onSeat` in `OrgViews.tsx` and "a seat press opens the panel" fails; wrap the page in a
 * new parent only when the panel opens and "the page is not redrawn" fails (Dev2, Dec 16: every press reloaded it).
 */
import { expect, jest, test } from "@jest/globals";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { OrgViews } from "../../../../../packages/organization/screens/page/OrgSlot";

jest.mock("../../../features/agent/useConsoleGrant", () => {
  const mint = async () => ({ accessToken: "token" });
  return { useConsoleGrant: () => mint };
});
jest.mock("../../../features/console/files/useReadNote", () => ({ useReadNote: () => jest.fn() }));
jest.mock("../../../features/console/files/useWriteNote", () => ({ useWriteNote: () => jest.fn() }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const positions = [
  { id: "pos-1", title: "Chief", parent: null, actor: "user-1", kind: "human", areas: [] },
  { id: "pos-2", title: "Builder", parent: "pos-1", actor: "forge", kind: "bot", areas: [], noteWritable: true, path: "organization/positions/builder.md", etag: "e" },
];

function Slot() {
  const [view, setView] = useState("office");
  return createElement(OrgViews, { workspaceId: "ws", slug: "team", role: "owner", compact: false, view, onView: setView });
}

test("a seat press opens the panel beside the chart, and Close shuts it", async () => {
  const fetchOriginal = globalThis.fetch;
  const bodies: Record<string, unknown>[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    const view = { chart: { positions, links: [], rules: [], authorizedHumans: {} }, version: 1, held: [], cards: {} };
    return { status: 200, json: async () => view } as Response;
  }) as typeof fetch;
  const host = document.createElement("div");
  const root = createRoot(host);
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  try {
    await act(async () => root.render(createElement(Slot)));
    // The office is the first view; the chart is one press away.
    await act(async () => find("org-view-chart")?.click());
    expect(find("seat-settings-panel")).toBeNull();
    const seat = find("org-seat-pos-2");
    if (!seat) throw new Error("no seat");
    await act(async () => seat.click());
    expect(find("seat-settings-panel")).not.toBeNull();
    // The page is not redrawn: the same seat element is still there, so nothing reloaded.
    expect(find("org-seat-pos-2")).toBe(seat);
    expect(host.textContent).toContain("Forge");
    expect(bodies).toContainEqual(expect.objectContaining({ action: "chart", seats: true }));
    await act(async () => find("org-panel-close")?.click());
    expect(find("seat-settings-panel")).toBeNull();
  } finally {
    act(() => root.unmount());
    globalThis.fetch = fetchOriginal;
  }
});
