/**
 * @jest-environment jsdom
 */
/**
 * With the rebuilt pages on, a press on an area opens the Areas app's own panel (`rebuiltPanel.tsx`), and a goal typed
 * there reaches the area's own note as the line today's panel writes.
 *
 * Sabotage, confirmed: `PanelSlot` in `AreasView.tsx` always drawing today's panel.
 */
import { afterEach, expect, jest, test } from "@jest/globals";
import { act } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
jest.mock("../../../features/console/files/useReadNote", () => ({ useReadNote: () => async () => ({ ok: true, status: 200 }) }));
jest.mock("../../../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No fixture gateway session");
  },
}));

import { rebuiltAreas } from "../../../features/console/files/folderPage/areas/rebuiltSwitch";
import type { ListNote } from "../../../features/console/files/listBlock/model";
import type { FolderListing } from "../../../features/console/files/types";
import { entry, host, mount, one, press, strip, unmountAll, windowOf, type Write } from "../../projectPage/fixtures";

const LISTING: FolderListing = { path: "areas", folderDefault: "team", entries: [entry("folder", "areas/finance")], truncated: false, manifestUsable: true };

afterEach(() => {
  unmountAll();
  rebuiltAreas.forced = null;
});

test("a press draws the new panel, and its goal is written to the area's note", async () => {
  windowOf(1440);
  rebuiltAreas.forced = true;
  const writes: Write[] = [];
  const notes: ListNote[] = [
    { path: "areas/about.md", properties: {} },
    { path: "areas/finance/about.md", properties: { owner: "@nora", metrics: ["Monthly cost, target under $600"] } },
  ];
  await mount(host(writes, { notes }), LISTING);
  await press(one("area-row-areas/finance"));
  // Only the new panel names the metric's row "Name".
  expect(strip(one("area-panel").textContent)).toContain("Name");
  const goal = one("area-panel-goal") as HTMLInputElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(goal, "$500");
    goal.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void goal.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
  expect(writes.filter(([, key]) => key === "metrics")).toEqual([["areas/finance/about.md", "metrics", ["Monthly cost · target at most $500"]]]);
});
