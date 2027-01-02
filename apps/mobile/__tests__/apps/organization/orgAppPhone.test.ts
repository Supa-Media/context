/**
 * @jest-environment jsdom
 *
 * The Organization page on a phone: the chart stays under whatever is opened over it, the list is a page behind the
 * team's name, and the shell is told what the New key makes and what Back leaves.
 *
 * SABOTAGE: drop `usePhoneWorkPage` in `OrgPhone.tsx` and the tests of the New key and Back fail; draw the panel in the
 * chart's place and the first fails; drop the focus from `PushedPage.web.tsx` or `useKeepsFocus` from `OrgPhone.tsx` and the
 * keyboard's tests fail; drop `clearToasts` from `publish` in `OrgApp.tsx` and the half-published one fails.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { SafeAreaInsetsContext } from "react-native-safe-area-context";
import { OrgAppView } from "../../../../../packages/organization/screens/app/OrgApp";
import { forgetOrgDrafts, orgDraft, setOrgDraft } from "../../../../../packages/organization/screens/app/draft";
import { ORG_HOME, type OrgAddress } from "../../../../../packages/organization/screens/app/orgAddress";
import { PhoneShellProvider, type PhoneShellApi, type WorkPage } from "../../../features/console/phoneShell/PhoneShellContext";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, COMPANY_PROJECTS, companyReading } from "../../../features/e2e/organization/orgAppCompany";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
jest.mock("../../../../../packages/organization/screens/app/chart/ChartCanvas", () => jest.requireActual("../../../../../packages/organization/screens/app/chart/ChartCanvas.web") as object);
jest.mock("../../../features/console/phoneShell/PushedPage", () => jest.requireActual("../../../features/console/phoneShell/PushedPage.web") as object);

let host: HTMLElement;
let root: Root;
let work: WorkPage | null = null;
let busy = false;
/** Whether the next publish stops half way. */
let stops = false;
const toProjects = jest.fn();
const shell = { setWorkPage: (page: WorkPage | null) => void (work = page), search: jest.fn(), work: { at: "org", projects: toProjects, org: () => {} } } as unknown as PhoneShellApi;

function Page({ canEdit }: { canEdit: boolean }) {
  const [address, go] = useState<OrgAddress>(ORG_HOME);
  const [left, setLeft] = useState<number | null>(null);
  return createElement(OrgAppView, {
    model: COMPANY, live: COMPANY_LIVE, holders: COMPANY_HOLDERS, projects: COMPANY_PROJECTS, reading: companyReading, metricNames: [], workspace: { id: "ws-phone", name: "Lumio" }, me: null,
    address, go, canEdit, compact: true, now: COMPANY_NOW, reload: async () => undefined,
    publishing: { busy, left, said: left === null ? null : "Try again.", publish: async () => (stops ? (setLeft(2), false) : true), drop: async () => undefined },
  });
}
const draw = (canEdit = true) =>
  act(async () => root.render(createElement(SafeAreaInsetsContext.Provider, { value: { top: 47, bottom: 34, left: 0, right: 0 } }, createElement(PhoneShellProvider, { value: shell }, createElement(Page, { canEdit })))));
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = (id: string) => act(async () => find(id)!.click());

beforeEach(() => {
  forgetOrgDrafts();
  busy = false;
  stops = false;
  toProjects.mockClear();
  for (const [key, value] of [["clientWidth", 390], ["clientHeight", 600]] as const) Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => value });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  for (const key of ["clientWidth", "clientHeight"]) delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
});

test("a position opens over the chart, which stays, and Back leaves it", async () => {
  await draw();
  await press("org-seat-pos-3");
  expect(find("org-panel")).not.toBeNull();
  expect(find("org-chart")).not.toBeNull();
  await act(async () => work!.back!());
  expect(work!.back).toBeNull();
});

test("the team's name opens the list, and a team picked there is the one drawn", async () => {
  await draw();
  expect(find("org-side")).toBeNull();
  expect(find("org-teams")!.textContent).toContain("Everyone");
  await press("org-teams");
  expect(find("org-team-pos-13")).not.toBeNull();
  expect(work!.back).not.toBeNull();
  await press("org-team-pos-13");
  expect(work!.back).toBeNull();
  expect(find("org-teams")!.textContent).toContain("Growth lead’s team");
});

test("the New key makes a position or an area, and nothing for somebody who can only look", async () => {
  await draw();
  expect(Object.keys(work!.news)).toEqual(["position", "area"]);
  await act(async () => work!.news.position!());
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => root.unmount());
  root = createRoot(host);
  await draw(false);
  expect(work!.news).toEqual({});
});

test("Projects is one press away, and the office another", async () => {
  await draw();
  await act(async () => find("phone-work")!.querySelectorAll<HTMLElement>('[role="tab"], [role="radio"], button')[0]!.click());
  expect(toProjects).toHaveBeenCalled();
  await press("org-app-view-office");
  expect(find("org-office")).not.toBeNull();
});

test("while changes wait, Undo and Publish stand where Chart and Office did", async () => {
  await draw();
  expect(find("org-publish")).toBeNull();
  await act(async () => setOrgDraft("ws-phone", () => ({ edits: [{ kind: "seat.set", id: "pos-6", title: "Platform lead" }] })));
  expect(find("org-publish")).not.toBeNull();
  expect(find("org-undo")).not.toBeNull();
  expect(find("org-app-view")).toBeNull();
});

test("a publish that stops half way leaves Publish and Drop the rest, and no Undo", async () => {
  stops = true;
  await draw();
  await press("org-seat-pos-13");
  await press("org-remove-seat");
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].at(-1)?.click());
  expect(document.body.textContent).toContain("Undo");
  await press("org-publish");
  // Why it stopped is said whole, and never cut to an ellipsis.
  const why = [...find("org-publish-failed")!.querySelectorAll("*")].find((each) => each.textContent === "Try again.")!;
  expect(getComputedStyle(why).textOverflow).not.toBe("ellipsis");
  expect(find("org-publish")).not.toBeNull();
  expect(document.body.textContent).not.toContain("Undo");
});

test("nothing is taken back while it is being published or is half published", async () => {
  const edits = [{ kind: "seat.set" as const, id: "pos-6", title: "Platform lead" }];
  await draw();
  await act(async () => setOrgDraft("ws-phone", () => ({ edits, busy: true })));
  await press("org-undo");
  expect(orgDraft("ws-phone").edits).toHaveLength(1);
  await act(async () => setOrgDraft("ws-phone", () => ({ busy: false })));
  await press("org-undo");
  expect(orgDraft("ws-phone").edits).toHaveLength(0);
});

const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 400))));

test("the keyboard goes along to a page over the chart, and back to what opened it", async () => {
  await draw();
  find("org-seat-pos-3")!.focus();
  await press("org-seat-pos-3");
  await settle();
  expect(document.activeElement).toBe(find("org-panel-back"));
  await press("org-panel-back");
  await settle();
  expect(document.activeElement).toBe(find("org-seat-pos-3"));
  find("org-teams")!.focus();
  await press("org-teams");
  await settle();
  expect(document.activeElement).toBe(find("org-back"));
  await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await settle();
  expect(find("org-side")).toBeNull();
  expect(document.activeElement).toBe(find("org-teams"));
});

test("the keyboard follows Undo and Publish as they come and go", async () => {
  await draw();
  find("org-seat-pos-13")!.focus();
  await press("org-seat-pos-13");
  await settle();
  find("org-remove-seat")!.focus();
  await press("org-remove-seat");
  await settle();
  expect(document.activeElement).toBe(find("org-undo"));
  await press("org-undo");
  await settle();
  expect(document.activeElement).not.toBe(document.body);
});

test("what was found in the list is still there on the way back from it", async () => {
  await draw();
  await press("org-teams");
  await press("org-search");
  await act(async () => {
    const field = find("org-search-field") as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "pipeline");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await press("org-found-pos-3");
  expect(find("org-panel")).not.toBeNull();
  await act(async () => work!.back!());
  expect((find("org-search-field") as HTMLInputElement).value).toBe("pipeline");
  // Escape is Back's own step: it shuts the page that covers the search, and not the search under it.
  const escape = () => act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await press("org-found-pos-3");
  await escape();
  expect((find("org-search-field") as HTMLInputElement).value).toBe("pipeline");
  expect(work!.back).not.toBeNull();
  await escape();
  expect(find("org-search-field")).toBeNull();
  await act(async () => work!.back!());
  expect(work!.back).toBeNull();
});

test("a metric, which has no address, goes back a step at a time", async () => {
  await draw();
  const area = COMPANY.areas.find((each) => each.seat !== null && each.metrics.length > 1)!;
  await act(async () => (find(`org-area-${area.id}`) ?? find(`org-seat-${area.seat}`))!.click());
  if (find(`org-panel-row-${area.metrics[1]!.id}`) === null) await press(`org-panel-row-${area.metrics[0]!.id}`);
  const under = find("org-panel")!.textContent;
  await press(`org-panel-row-${area.metrics[1]!.id}`);
  expect(find("org-panel")!.textContent).not.toBe(under);
  await act(async () => work!.back!());
  expect(find("org-panel")!.textContent).toBe(under);
  await act(async () => work!.back!());
  expect(work!.back).toBeNull();
});
