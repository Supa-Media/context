/**
 * @jest-environment jsdom
 *
 * What the Organization app shows when it has no chart to draw, and when a publish stops half way.
 *
 * SABOTAGE: take the box off "Try again" in `OrgApp.tsx`, or `lines` off the failed line in `OrgBar.tsx`.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { OrgApp } from "../features/console/orgApp/OrgApp";
import { OrgBar } from "../features/console/orgApp/OrgBar";
import { ORG_HOME } from "../features/console/orgApp/orgAddress";
import { OrgUiContext, useOrgUi } from "../features/console/orgApp/orgUi";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, companyReading } from "../features/e2e/orgAppCompany";

let mockRead: unknown;
jest.mock("../features/console/orgApp/useOrgData", () => ({ useOrgData: () => ({ read: mockRead, reload: async () => undefined }) }));
jest.mock("../features/console/orgApp/usePublish", () => ({ usePublish: () => ({}) }));
jest.mock("../features/console/orgPage/positionMailClient", () => ({ usePositionMail: () => async () => ({}) }));
jest.mock("../features/console/orgPage/peopleNames", () => ({ usePlace: () => ({ name: "Lumio" }), usePeopleNames: () => new Map() }));
jest.mock("../features/console/mailPage/MailRouteContext", () => ({ useMailRoute: () => undefined }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLElement;
let root: Root;
const route = { open: true, workspaceId: "ws", slug: "lumio", openOrg: () => undefined, closeOrg: () => undefined, toggle: () => undefined };
const find = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

test("while it reads, the page says so with the shared loading mark", async () => {
  mockRead = { kind: "loading" };
  await act(async () => root.render(createElement(OrgApp, { route, compact: false })));
  expect(find("org-app-loading")?.getAttribute("aria-label")).toBe("Loading the organization");
});

test("Try again stands under what went wrong, not at the page's edge", async () => {
  mockRead = { kind: "failed", said: "The chart couldn’t be read." };
  await act(async () => root.render(createElement(OrgApp, { route, compact: false })));
  const box = find("org-app-retry")!.parentElement!;
  expect(box.getAttribute("data-testid")).toBe("org-app-retry-box");
  expect(window.getComputedStyle(box).alignSelf).toBe("center");
});

test("a publish that stopped says all of it, however narrow the bar", async () => {
  const said = "Change DevOps lead didn’t go through. Try again. 2 changes left to publish.";
  function Page() {
    const ui = useOrgUi({ model: COMPANY, live: COMPANY_LIVE, holders: COMPANY_HOLDERS, projects: { kind: "loading" }, reading: companyReading, metricNames: [], workspace: { id: "ws", name: "Lumio" }, me: null, address: ORG_HOME, go: () => undefined, canEdit: true, compact: true, now: COMPANY_NOW });
    const publishing = { busy: false, left: 2, said, publish: async () => false, drop: async () => undefined };
    return createElement(OrgUiContext.Provider, { value: ui }, createElement(OrgBar, { publishing, onPublish: () => undefined, onDrop: () => undefined, areasFailed: false }));
  }
  await act(async () => root.render(createElement(Page)));
  const words = [...find("org-publish-failed")!.querySelectorAll<HTMLElement>("*")].find((node) => node.textContent === said && node.children.length === 0)!;
  // A clamped line is drawn as a WebKit box; one that says all of it is not.
  expect(words.className).not.toContain("WebkitBoxOrient");
});
