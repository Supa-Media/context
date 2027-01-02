/** @jest-environment jsdom */

import { expect, jest, test } from "@jest/globals";
import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import type { NotePage } from "@context/sdk";
import type { FolderListSource } from "../../../features/console/files/listBlock/model";
import { ORG_HOME } from "../../../../../packages/organization/screens/app/orgAddress";
import { OrgSide } from "../../../../../packages/organization/screens/app/OrgSide";
import { OrgUiContext, useOrgUi } from "../../../../../packages/organization/screens/app/orgUi";
import { OrgPanel } from "../../../../../packages/organization/screens/app/panel/OrgPanel";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, COMPANY_PROJECTS, companyReading } from "../../../features/e2e/organization/orgAppCompany";
import { render } from "../../botRunner/fixtures";
import { all, one, press } from "../../projectPage/fixtures";

jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function projects() {
  const queryNotes = jest.fn(async (): Promise<NotePage> => ({
    kind: "noteQuery",
    nextCursor: null,
    rows: ["pipeline", "pipeline-nora", "@ada"].map((assignee, i) => ({
      noteId: `note-${i}`,
      path: `projects/item-${i}/about.md`,
      diagnosis: {
        state: "dependency",
        reason: `Waiting on request ${i}`,
        next: `Check request ${i}`,
        owner: assignee,
        step: "Review",
        stepId: "review",
        due: "2027-01-31",
        percent: 50,
        total: 60,
        remaining: 30,
      },
      properties: { title: `Delivery ${i}`, id: `ACME-${i + 1}`, status: "in progress", assignee, owner: "pipeline" },
    })),
  }));
  return { load: async () => ({ complete: true, notes: [] }), queryNotes };
}

function Organization({ projectSource, seat, workspace = "ws" }: { projectSource: FolderListSource; seat: string; workspace?: string }) {
  const ui = useOrgUi({
    model: COMPANY,
    live: COMPANY_LIVE,
    holders: COMPANY_HOLDERS,
    projects: COMPANY_PROJECTS,
    projectSource,
    reading: companyReading,
    metricNames: [],
    workspace: { id: workspace, name: "Lumio" },
    me: null,
    address: { ...ORG_HOME, seat },
    go: () => undefined,
    canEdit: false,
    compact: false,
    now: COMPANY_NOW,
  });
  return createElement(OrgUiContext.Provider, { value: ui }, createElement(Fragment, null, createElement(OrgSide), createElement(OrgPanel)));
}

test.each([
  ["pos-3", "Delivery 0"],
  ["pos-1", "Delivery 2"],
])("the organization overview and %s read separately, only on request", async (seat, title) => {
  const projectSource = projects();
  const container = await render(createElement(Organization, { projectSource, seat }));
  const holder = one("org-panel-projects", container);
  const overview = one("org-side", container);
  expect(projectSource.queryNotes).not.toHaveBeenCalled();
  await press(one("project-controller-toggle", holder));
  expect(holder.textContent).toContain(title);
  expect(holder.textContent).toContain("Waiting on request");
  expect(holder.textContent).toContain("Check request");
  expect(holder.textContent).toContain("Due 2027-01-31");
  expect(holder.textContent).not.toContain("Delivery 1");
  expect(overview.textContent).not.toContain(title);
  await press(one("project-controller-toggle", overview));
  expect(overview.textContent).toContain("Delivery 1");
  expect(overview.textContent).toContain(title);
});

test("changing workspace closes the disclosure, even for the same seat", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const draw = (workspace: string, projectSource: FolderListSource) =>
    act(async () => root.render(createElement(Organization, { projectSource, seat: "pos-3", workspace })));
  try {
    await draw("first", projects());
    await press(one("project-controller-toggle", one("org-panel-projects", container)));
    expect(container.textContent).toContain("Delivery 0");
    const next = projects();
    await draw("second", next);
    expect(container.textContent).not.toContain("Delivery 0");
    expect(next.queryNotes).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

test("a vacant position only has the workspace overview", async () => {
  const container = await render(createElement(Organization, { projectSource: projects(), seat: "pos-15" }));
  expect(all("project-controller-toggle", container)).toEqual([one("project-controller-toggle", one("org-side", container))]);
});
