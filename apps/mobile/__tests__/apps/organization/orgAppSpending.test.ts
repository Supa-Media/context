/** @jest-environment jsdom */

/**
 * The org page's Spending section: today's total and the daily cap. Owners edit it; nobody else sees an edit control.
 * The save goes through the callback, so a failed save leaves the editor open with its reason.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ORG_HOME, type OrgAddress } from "../../../../../packages/organization/screens/app/orgAddress";
import { Spending } from "../../../../../packages/organization/screens/app/side/Spending";
import { forgetOrgDrafts } from "../../../../../packages/organization/screens/app/draft";
import { Still } from "../../../../../packages/organization/screens/app/chart/still";
import { OrgUiContext, useOrgUi, type OrgUi } from "../../../../../packages/organization/screens/app/orgUi";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, COMPANY_PROJECTS, companyReading } from "../../../features/e2e/organization/orgAppCompany";
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let ui: OrgUi;

function Wrap({ spending, canChangeSpending = true, saveSpending }: {
  spending: OrgUi["spending"];
  canChangeSpending?: boolean;
  saveSpending?: (dollars: number | null) => Promise<string | null>;
}) {
  const [address, go] = useState<OrgAddress>({ ...ORG_HOME, view: "chart" });
  ui = useOrgUi({
    model: COMPANY, live: "unread" in (spending ?? {}) ? COMPANY_LIVE : { ...COMPANY_LIVE, spending }, holders: COMPANY_HOLDERS, projects: COMPANY_PROJECTS, reading: companyReading, metricNames: [],
    workspace: { id: "ws", name: "Lumio" }, me: null, address, go, canEdit: true, compact: false, now: COMPANY_NOW,
    spending, canChangeSpending, ...(saveSpending === undefined ? {} : { saveSpending }),
  });
  return createElement(OrgUiContext.Provider, { value: ui }, createElement(Still, null, createElement(Spending)));
}
const draw = (props: Parameters<typeof Wrap>[0]) => act(async () => root.render(createElement(Wrap, props)));
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(async () => find(id)!.click());
const type = (value: string) =>
  act(async () => {
    const field = find("org-spending-field") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

beforeEach(() => {
  forgetOrgDrafts();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

test("shows today's spend against the cap, and a set cap reads as no cap", async () => {
  await draw({ spending: { totalUsd: 30, paidUsd: 10.89 } });
  expect(find("org-spending-paid")?.textContent).toContain("$10.89 of $30");
  expect(find("org-spending-left")?.textContent).toBe("$19.11 left today");
  expect(find("org-spending-cap")?.textContent).toBe("$30");
  expect(find("org-spending-edit-open")).toBeNull();
  expect(find("org-spending-hint")?.textContent).toBe("New runs stop at the cap. Resets at midnight ET.");
  await draw({ spending: { totalUsd: null, paidUsd: 3 } });
  expect(find("org-spending-paid")?.textContent).toBe("$3");
  expect(find("org-spending-cap")?.textContent).toBe("No cap");
  expect(find("org-spending-meter")).toBeNull();
  expect(find("org-spending-hint")?.textContent).toBe("No daily limit on what all bots spend.");
});

test("at the cap says so and shows no money left", async () => {
  await draw({ spending: { totalUsd: 30, paidUsd: 30 } });
  expect(find("org-spending-paid")?.textContent).toContain("$30 of $30");
  expect(find("org-spending-at-cap")?.textContent).toBe("Cap reached — bots paused");
  expect(find("org-spending-left")).toBeNull();
});

test("an owner edits the cap; an invalid cap is refused; a failed save stays open", async () => {
  const saved: (number | null)[] = [];
  let fail: string | null = null;
  await draw({ spending: { totalUsd: 30, paidUsd: 10.89 }, saveSpending: async (dollars) => (saved.push(dollars), fail) });
  await press("org-spending-edit-open");
  expect(find("org-spending-field")).not.toBeNull();
  await type("0");
  await press("org-spending-save");
  expect(find("org-spending-problem")?.textContent).toBe("Enter dollars, more than $0 and up to $5,000.");
  expect(saved).toEqual([]);
  await type("50");
  fail = "That change could not be saved.";
  await press("org-spending-save");
  expect(saved).toEqual([50]);
  expect(find("org-spending-problem")?.textContent).toBe("That change could not be saved.");
  fail = null;
  await press("org-spending-remove");
  expect(saved).toEqual([50]); // Remove cap asks first and saves nothing yet.
  expect(find("org-spending-remove-confirm")).not.toBeNull();
  await press("org-spending-remove-yes");
  expect(saved).toEqual([50, null]);
  expect(find("org-spending-field")).toBeNull();
});

test("today's spend unread says so", async () => {
  await draw({ spending: { unread: true } });
  expect(find("org-spending-unread")?.textContent).toBe("Can’t read today’s spend right now");
});
