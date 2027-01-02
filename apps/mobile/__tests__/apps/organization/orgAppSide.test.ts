/** @jest-environment jsdom */

/**
 * The list on the left of the Organization app: what its boxes turn on together, whose team is picked, and what search
 * finds.
 *
 * SABOTAGE: leave Numbers pressable with Areas off, or let the search keep the Escape that should shut it, and these fail.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ORG_HOME, type OrgAddress } from "../../../../../packages/organization/screens/app/orgAddress";
import { OrgSide } from "../../../../../packages/organization/screens/app/OrgSide";
import { forgetOrgDrafts } from "../../../../../packages/organization/screens/app/draft";
import { OrgUiContext, useOrgUi, type OrgUi } from "../../../../../packages/organization/screens/app/orgUi";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, COMPANY_PROJECTS, companyReading } from "../../../features/e2e/organization/orgAppCompany";
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let ui: OrgUi;

function Side({ start, compact }: { start: Partial<OrgAddress>; compact: boolean }) {
  const [address, go] = useState<OrgAddress>({ ...ORG_HOME, ...start });
  ui = useOrgUi({
    model: COMPANY, live: COMPANY_LIVE, holders: COMPANY_HOLDERS, projects: COMPANY_PROJECTS, reading: companyReading, metricNames: [], workspace: { id: "ws", name: "Lumio" }, me: null,
    address, go, canEdit: true, compact, now: COMPANY_NOW,
  });
  return createElement(OrgUiContext.Provider, { value: ui }, createElement(OrgSide));
}
const draw = (start: Partial<OrgAddress> = {}, compact = false) => act(async () => root.render(createElement(Side, { start, compact })));
const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(async () => find(id)!.click());
const box = (id: string) => [find(`org-show-${id}`)?.getAttribute("aria-checked"), find(`org-show-${id}`)?.getAttribute("aria-disabled") === "true"];
const rows = (start: string) => [...host.querySelectorAll<HTMLElement>(`[data-testid^="${start}"]`)].map((row) => row.dataset.testid!.slice(start.length));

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

test("with the areas off their numbers can't be asked for, and everybody is shown", async () => {
  await draw();
  expect([box("areas"), box("numbers"), box("every"), box("unheld")]).toEqual([["true", false], ["true", false], ["false", false], ["false", false]]);
  await press("org-show-areas");
  expect([box("areas"), box("numbers"), box("every"), box("unheld")]).toEqual([["false", false], ["false", true], ["false", true], ["true", true]]);
  const was = ui.show;
  await press("org-show-numbers");
  await press("org-show-unheld");
  expect(ui.show).toEqual(was);
  // Back on, each is as it was left.
  await press("org-show-areas");
  expect([box("numbers"), box("unheld")]).toEqual([["true", false], ["false", false]]);
  await press("org-show-waiting");
  expect(ui.show.waiting).toBe(true);
});

test("project names wait for Projects, and with Projects on everybody is shown", async () => {
  await draw();
  expect([box("projects"), box("titles"), box("unheld")]).toEqual([["false", false], ["false", true], ["false", false]]);
  await press("org-show-titles");
  expect(ui.show.titles).toBe(false);
  await press("org-show-projects");
  expect([box("projects"), box("titles"), box("unheld")]).toEqual([["true", false], ["false", false], ["true", true]]);
  await press("org-show-titles");
  expect(ui.show.titles).toBe(true);
});

test("the office has nothing to show more of, and a phone's list offers what a computer's does", async () => {
  await draw({ view: "office" });
  expect(find("org-show-areas")).toBeNull();
  act(() => root.unmount());
  root = createRoot(host);
  await draw({}, true);
  expect(find("org-show-areas")).not.toBeNull();
  expect(find("org-show-unheld")).not.toBeNull();
});

test("on a phone the list is a page over the chart, and Back or a team picked in it goes back", async () => {
  await draw({}, true);
  act(() => ui.setListing(true));
  await press("org-back");
  expect(ui.listing).toBe(false);
  act(() => ui.setListing(true));
  await press("org-team-pos-13");
  expect([ui.listing, ui.team?.id]).toEqual([false, "pos-13"]);
});

test("a team is a position with people under it, and what needs a look is in the picked one", async () => {
  await draw();
  const teams = rows("org-team-");
  expect(teams).toContain("pos-13");
  expect(teams).not.toContain("pos-15");
  expect(rows("org-look-")).toHaveLength(6);
  await press("org-team-pos-13");
  expect(ui.team?.id).toBe("pos-13");
  const inside = new Set([...ui.inTeam, ...COMPANY.areas.filter((area) => area.seat !== null && ui.inTeam.has(area.seat)).flatMap((area) => area.metrics.map((metric) => metric.id))]);
  expect(rows("org-look-").every((id) => inside.has(id))).toBe(true);
});

test("search finds positions, holders, areas and metrics, opens one, and Escape shuts it", async () => {
  await draw();
  await press("org-search");
  const field = () => find("org-search-field") as HTMLInputElement;
  const type = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), text);
      field().dispatchEvent(new Event("input", { bubbles: true }));
    });
  await type("pipeline");
  expect(rows("org-found-")).toContain("pos-3");
  await type("zzz");
  expect(find("org-search-none")).not.toBeNull();
  await type("net burn");
  await press(`org-found-${rows("org-found-")[0]}`);
  expect(ui.open?.id).toMatch(/finance/);
  await act(async () => void field().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  expect(find("org-search-field")).toBeNull();
  expect(ui.open).not.toBeNull();
});
