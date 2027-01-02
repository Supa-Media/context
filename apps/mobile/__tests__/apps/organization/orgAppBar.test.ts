/**
 * @jest-environment jsdom
 *
 * The Organization app's bar: Add gives its place to Undo and Publish while changes wait, and the keyboard follows.
 *
 * SABOTAGE: drop `useKeepsFocus` in `OrgBar.tsx` and the focus falls to the page's body.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { forgetOrgDrafts } from "../../../../../packages/organization/screens/app/draft";
import { OrgBar } from "../../../../../packages/organization/screens/app/OrgBar";
import { ORG_HOME, type OrgAddress } from "../../../../../packages/organization/screens/app/orgAddress";
import { OrgUiContext, useOrgUi, type OrgUi } from "../../../../../packages/organization/screens/app/orgUi";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, COMPANY_PROJECTS, companyReading } from "../../../features/e2e/organization/orgAppCompany";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLElement;
let root: Root;
let ui: OrgUi;
const publishing = { busy: false, left: null, said: null, publish: async () => true, drop: async () => undefined };

function Page() {
  const [address, go] = useState<OrgAddress>(ORG_HOME);
  ui = useOrgUi({ model: COMPANY, live: COMPANY_LIVE, holders: COMPANY_HOLDERS, projects: COMPANY_PROJECTS, reading: companyReading, metricNames: [], workspace: { id: "ws-bar", name: "Lumio" }, me: null, address, go, canEdit: true, compact: false, now: COMPANY_NOW });
  return createElement(OrgUiContext.Provider, { value: ui }, createElement(OrgBar, { publishing, onPublish: () => undefined, onDrop: () => undefined, areasFailed: false }));
}
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const settle = () => act(async () => void jest.advanceTimersByTime(200));

beforeEach(async () => {
  jest.useFakeTimers();
  forgetOrgDrafts();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(createElement(Page)));
  await settle();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  jest.useRealTimers();
});

test("the keyboard goes to what stands where the pressed button was", async () => {
  find("org-add")!.focus();
  await act(async () => void ui.edit({ kind: "seat.set", id: "pos-6", title: "Platform lead" }));
  expect(find("org-add")).toBeNull();
  await settle();
  expect(document.activeElement).toBe(find("org-undo"));
  await act(async () => find("org-undo")!.click());
  await settle();
  expect(document.activeElement).toBe(find("org-add"));
});

test("a field somebody is typing in keeps the keyboard", async () => {
  const field = host.appendChild(document.createElement("input"));
  field.focus();
  await act(async () => void ui.edit({ kind: "seat.set", id: "pos-6", title: "Platform lead" }));
  await settle();
  expect(document.activeElement).toBe(field);
});
