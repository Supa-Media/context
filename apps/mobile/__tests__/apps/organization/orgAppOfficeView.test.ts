/** @jest-environment jsdom */

import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AccessibilityInfo } from "react-native";
import type { OrgAddress } from "../../../../../packages/organization/screens/app/orgAddress";
import { ORG_HOME } from "../../../../../packages/organization/screens/app/orgAddress";
import { forgetOrgDrafts } from "../../../../../packages/organization/screens/app/draft";
import { OrgUiContext, useOrgUi, type OrgUi } from "../../../../../packages/organization/screens/app/orgUi";
import { OrgOffice } from "../../../../../packages/organization/screens/app/office/OrgOffice";
import type { OrgReplay } from "../../../../../packages/organization/screens/office/officeReplay";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, COMPANY_PROJECTS, companyReading } from "../../../features/e2e/organization/orgAppCompany";
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let ui: OrgUi;
const go = jest.fn<(to: OrgAddress, how: "push" | "replace") => void>();

let live = COMPANY_LIVE;
const HOUR = 3_600_000;
/** One message and the ask it carried, an hour and a half in; answered an hour later. */
const replay = jest.fn(async (from: number, to: number): Promise<OrgReplay | null> => ({
  from, to, bots: [], truncated: false,
  positions: COMPANY_LIVE.positions.map((each) => ({ ...each, obligations: { open: 0, working: 0, waiting: 0, overdue: 0 } })),
  events: [
    { kind: "mail", at: from + 1.5 * HOUR, from: "pos-3", to: "pos-24" },
    { kind: "opened", at: from + 1.5 * HOUR, key: "a", position: "pos-24" },
    { kind: "cleared", at: from + 2.5 * HOUR, key: "a", position: "pos-24" },
  ],
}));

function Office({ address, compact }: { address: OrgAddress; compact: boolean }) {
  ui = useOrgUi({
    model: COMPANY, live, replay, holders: COMPANY_HOLDERS, projects: COMPANY_PROJECTS, reading: companyReading, metricNames: [], workspace: { id: "ws", name: "Lumio" }, me: null,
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
  live = COMPANY_LIVE;
  for (const [key, size] of [["offsetWidth", 1120], ["offsetHeight", 800], ["clientWidth", 1120], ["clientHeight", 800]] as const)
    Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => size });
  // Somebody who has not asked for less motion.
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(false);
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

const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const wait = (ms: number) => act(async () => new Promise((done) => setTimeout(done, ms)));
const key = (name: string) => act(() => void at("org-replay-hours")!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })));
const envelopes = () => host.querySelectorAll('[data-testid="org-office-mail"]').length;

test("live, an envelope is a message that has just been sent, flown once; older mail is not flown", async () => {
  live = { ...COMPANY_LIVE, mail: [{ from: "pos-3", to: "pos-24", at: COMPANY_NOW - 59_900 }, { from: "pos-24", to: "pos-3", at: COMPANY_NOW - 5 * 60_000 }] };
  await draw();
  await wait(200);
  expect(envelopes()).toBe(1);
  // The same mail read again is not flown again.
  live = { ...live, at: COMPANY_NOW + 30_000 };
  await draw();
  await wait(1700);
  expect(envelopes()).toBe(0);
});

test("a day played again shows its own piles, moves nobody, and gives back today", async () => {
  await draw();
  expect(at("org-room-rest")).not.toBeNull();
  await act(async () => at("org-office-replay")!.click());
  await wait(20);
  expect(replay.mock.calls.at(-1)!.map((each, i, all) => each - all[0]!)).toEqual([0, 24 * HOUR]);
  expect(at("org-room-rest")!.textContent).toContain("On a break now");
  expect(at("org-replay-hours")!.getAttribute("aria-valuetext")).toContain("this hour");
  await act(async () => at("org-replay-play")!.click());
  key("ArrowRight");
  key("ArrowRight");
  expect(desk("pos-24")!.getAttribute("aria-label")).toContain("1 waiting");
  expect(desk("pos-3")!.getAttribute("aria-label")).toContain("Nothing waiting");
  key("ArrowRight");
  expect(desk("pos-24")!.getAttribute("aria-label")).toContain("Nothing waiting");
  await act(async () => at("org-office-live")!.click());
  expect(desk("pos-3")!.getAttribute("aria-label")).toContain("33 waiting");
});

test("an earlier day is asked for by its own midnight, and a day that can't be read says so", async () => {
  await draw();
  await act(async () => at("org-office-replay")!.click());
  await wait(20);
  const asked = replay.mock.calls.length;
  replay.mockResolvedValueOnce(null);
  await act(async () => at("org-replay-earlier")!.click());
  await wait(20);
  expect(replay).toHaveBeenCalledTimes(asked); // Not until the day has stayed picked.
  await wait(450);
  expect(new Date(replay.mock.calls.at(-1)![0]).getHours()).toBe(0);
  expect(at("org-replay-said")!.textContent).toContain("Couldn’t load this");
  expect(desk("pos-3")!.getAttribute("aria-label")).toContain("33 waiting");
  await act(async () => at("org-replay-again")!.click());
  await wait(450);
  expect(at("org-replay-play")!.textContent).toBe("Pause");
  await act(async () => at("org-replay-later")!.click());
  expect(at("org-replay-day")!.textContent).toBe("Last 24 hours");
});
