/** @jest-environment jsdom */
/**
 * Organization is drawn once its read is in, and a failed one asked again waits like the first (`OrgApp.tsx`).
 *
 * Sabotage, each confirmed to fail: `tried` left out of `of` → "asked again".
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let mockRead: unknown;
// As `useOrgData` does: what failed is dropped in the same press.
const mockReload = jest.fn(async () => void (mockRead = { kind: "loading" }));
jest.mock("convex/react", () => ({ useQuery: () => undefined, useMutation: () => async () => null, useAction: () => async () => null, useConvex: () => ({}), useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }) }));
jest.mock("../../../../../packages/organization/screens/app/useOrgData", () => ({ useOrgData: () => ({ read: mockRead, reload: mockReload }) }));
jest.mock("../../../../../packages/organization/screens/app/usePublish", () => ({ usePublish: () => ({ busy: false, left: null }) }));
jest.mock("../../../../../packages/organization/screens/page/positionMailClient", () => ({ usePositionMail: () => async () => ({}) }));

import { OrgApp } from "../../../../../packages/organization/screens/app/OrgApp";
import { STAY_MS } from "@context/sdk/page";

let root: Root;
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const draw = (read: unknown) => {
  mockRead = read;
  act(() => root.render(createElement(OrgApp, { route: { workspaceId: "w", slug: "team", role: "owner", open: true } as never, compact: false })));
};
beforeEach(() => {
  jest.useFakeTimers();
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
  jest.useRealTimers();
});

test("waits for its read, then is drawn", () => {
  draw({ kind: "loading" });
  expect(find("organization-page-loading")).not.toBeNull();
  draw({ kind: "ready", model: { seats: [] } });
  expect([find("organization-page-loading"), find("org-app-empty") !== null]).toEqual([null, true]);
});

test("asked again after it failed, it says it is being read", () => {
  draw({ kind: "failed", said: "The chart couldn’t be read." });
  act(() => find("org-app-retry")!.click());
  expect(mockReload).toHaveBeenCalled();
  draw({ kind: "loading" });
  act(() => void jest.advanceTimersByTime(STAY_MS));
  expect([find("organization-page-loading") !== null, find("org-app-failed")]).toEqual([true, null]);
});
