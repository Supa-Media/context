/** @jest-environment jsdom */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { OrgAddress } from "../features/console/orgApp/orgAddress";
import { ORG_HOME } from "../features/console/orgApp/orgAddress";
import { forgetOrgDrafts } from "../features/console/orgApp/draft";
import { OrgUiContext, useOrgUi, type OrgUi } from "../features/console/orgApp/orgUi";
import { OrgOffice } from "../features/console/orgApp/office/OrgOffice";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, companyReading } from "../features/e2e/orgAppCompany";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let ui: OrgUi;
const go = jest.fn<(to: OrgAddress, how: "push" | "replace") => void>();

function Office({ address, compact }: { address: OrgAddress; compact: boolean }) {
  ui = useOrgUi({
    model: COMPANY, live: COMPANY_LIVE, holders: COMPANY_HOLDERS, reading: companyReading, metricNames: [], workspace: { id: "ws", name: "Lumio" }, me: null,
    address, go, canEdit: true, compact, now: COMPANY_NOW,
  });
  return createElement(OrgUiContext.Provider, { value: ui }, createElement(OrgOffice));
}
/** jsdom lays nothing out, so the page is told its size as a browser would tell it. */
async function draw(address: Partial<OrgAddress> = {}, compact = false) {
  await act(async () => {
    root.render(createElement(Office, { address: { ...ORG_HOME, view: "office", ...address }, compact }));
  });
  await act(async () => new Promise((done) => setTimeout(done, 20)));
}
const desk = (id: string) => host.querySelector<HTMLElement>(`[data-testid="org-desk-${id}"]`);

beforeEach(() => {
  forgetOrgDrafts();
  go.mockClear();
  for (const [key, size] of [["offsetWidth", 1120], ["offsetHeight", 800], ["clientWidth", 1120], ["clientHeight", 800]] as const)
    Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => size });
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    constructor(private readonly seen: (entries: { target: Element }[]) => void) {}
    observe(target: Element) {
      setTimeout(() => act(() => this.seen([{ target }])), 0);
    }
    unobserve() {}
    disconnect() {}
  };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

test("a desk says who sits there, what they hold and what waits; an empty one says so", async () => {
  await draw();
  expect(desk("pos-3")?.getAttribute("aria-label")).toBe("Pipeline, CTO and 2 more positions. 33 waiting, oldest 33 hours, more than usual");
  expect(desk("pos-3")?.textContent).toContain("33 waiting");
  expect(desk("pos-1")?.getAttribute("aria-label")).toBe("@ada, Company lead. Nothing waiting");
  expect(desk("pos-15")?.getAttribute("aria-label")).toBe("Nobody yet, Metric health");
  expect(desk("pos-8")).toBeNull();
});

test("a press opens the position, a right-click its menu, and a room's name picks its team", async () => {
  await draw();
  act(() => desk("pos-3")!.click());
  expect(go).toHaveBeenLastCalledWith(expect.objectContaining({ seat: "pos-3" }), "push");
  act(() => void desk("pos-24")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50 })));
  expect(ui.menu).toEqual({ subject: { kind: "seat", id: "pos-24" }, anchor: { x: 40, y: 50 } });
  act(() => host.querySelector<HTMLElement>('[data-testid="org-room-name-pos-3"]')!.click());
  expect(go).toHaveBeenLastCalledWith(expect.objectContaining({ team: "pos-3", seat: null }), "push");
});

test("the open position is marked at its holder's one desk, and only there", async () => {
  await draw({ seat: "pos-16" });
  expect([...host.querySelectorAll("[aria-current]")].map((each) => each.getAttribute("data-testid"))).toEqual(["org-desk-pos-3"]);
});

test("on a phone the rooms are lists, with no hall and no mail going by", async () => {
  await draw({}, true);
  expect(desk("pos-3")).not.toBeNull();
  expect(host.querySelector('[data-testid="org-office-area"]')).toBeNull();
  expect(host.querySelector('[data-testid="org-office-mail"]')).toBeNull();
});
