/** @jest-environment jsdom */

import { expect, jest, test } from "@jest/globals";
import { act, createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import type { NotePage } from "@context/sdk";
import { ConsoleDataProvider } from "../../../features/console/ConsoleDataContext";
import type { ConsoleData } from "../../../features/console/types";
import { AppChecks } from "../../../features/console/files/folderPage/appHost/AppChecks";
import { folderScreens } from "../../../features/console/plugins/bundledScreens";
import type { FolderListSource } from "../../../features/console/files/listBlock/model";
import { ORG_HOME } from "../../../../../packages/organization/screens/app/orgAddress";
import { OrgSide } from "../../../../../packages/organization/screens/app/OrgSide";
import { OrgUiContext, useOrgUi } from "../../../../../packages/organization/screens/app/orgUi";
import { OrgPanel } from "../../../../../packages/organization/screens/app/panel/OrgPanel";
import { COMPANY, COMPANY_HOLDERS, COMPANY_LIVE, COMPANY_NOW, COMPANY_PROJECTS, companyReading } from "../../../features/e2e/orgAppCompany";
import { CARD, fakeIO, page, render, status } from "../../botRunner/fixtures";
import { all, one, press } from "../../projectPage/fixtures";

const ProjectChecks = folderScreens.Checks;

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

test("two bots with the same name see their own work by mail name", async () => {
  const source = projects();
  const container = await page(fakeIO(status("idle", 0)), {
    only: "bots/nora/pipeline",
    source,
    all: [
      { path: "bots/tess/pipeline/about.md", properties: { ...CARD, holder: "Pipeline", belongs_to: "@tess", mail_name: "pipeline" } },
      { path: "bots/nora/pipeline/about.md", properties: { ...CARD, holder: "Pipeline", mail_name: "pipeline-nora" } },
    ],
  });
  expect(source.queryNotes).not.toHaveBeenCalled();
  await press(one("project-controller-toggle", container));
  expect(container.textContent).toContain("Delivery 1");
  expect(container.textContent).toContain("Waiting on request 1");
  expect(container.textContent).toContain("Check request 1");
  expect(container.textContent).not.toContain("Delivery 0");
  expect(container.textContent).not.toContain("Delivery 2");
});

const indexed = (path: string, title: string, n: number) => ({
  path,
  noteId: "idx-" + n,
  properties: { id: "TEAM-" + n, title, assignee: "pipeline" },
});

test("only the query speaks for its own rows, and the index adds other visible projects", async () => {
  const source = {
    ...projects(),
    loadProjects: async () => [
      indexed("projects/item-0/about.md", "Superseded", 1),
      indexed("teams/mobile/overview.md", "Other folder", 2),
      indexed("projects/launch/README.md", "Other front", 3),
      indexed("archive/old.md", "Archived item", 4),
      { ...indexed("scratch.md", "Just a task", 5), properties: { id: "42", title: "Just a task", assignee: "pipeline" } },
    ],
  };
  const container = await render(createElement(ProjectChecks, { source, holder: "pipeline" }));
  await press(one("project-controller-toggle", container));
  expect(container.textContent).toContain("Delivery 0");
  expect(container.textContent).toContain("Other folder");
  expect(container.textContent).toContain("Other front");
  expect(container.textContent).not.toMatch(/Superseded|Archived item|Just a task|Delivery 1|Delivery 2/);
});

test.each(["launch.md", "projects/mobile/index.md"])("individual checks use the exact indexed path for %s", async (project) => {
  const source = { ...projects(), loadProjects: async () => [indexed(project, "Selected record", 1), indexed("elsewhere.md", "Another record", 2)] };
  const container = await render(createElement(ProjectChecks, { source, project }));
  expect(source.queryNotes).not.toHaveBeenCalled();
  expect(container.textContent).toContain("Selected record");
  expect(container.textContent).not.toContain("Another record");
});

test.each(["incomplete_properties", "access_denied"])("a query error of %s only falls back for incomplete indexing", async (message) => {
  const source = {
    ...projects(),
    queryNotes: async () => {
      throw new Error(message);
    },
    loadProjects: jest.fn(async () => [indexed("projects/launch/about.md", "Available record", 1)]),
  };
  const container = await render(createElement(ProjectChecks, { source, project: "projects/launch/about.md" }));
  if (message === "incomplete_properties") {
    expect(container.textContent).toContain("Partial index");
    expect(container.textContent).toContain("Available record");
  } else {
    expect(source.loadProjects).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Couldn’t read projects");
  }
});

test("a burst of mirror changes discards the stale snapshot and shares one fresh read", async () => {
  let signal = () => {};
  let finish!: (page: NotePage) => void;
  const pending = new Promise<NotePage>((resolve) => {
    finish = resolve;
  });
  const latest = await projects().queryNotes();
  const queryNotes = jest.fn<() => Promise<NotePage>>().mockReturnValueOnce(pending).mockResolvedValue(latest);
  const source = {
    ...projects(),
    queryNotes,
    subscribe: (listener: () => void) => {
      signal = listener;
      return () => {};
    },
  };
  const container = await render(createElement(ProjectChecks, { source, project: "projects/item-0/about.md" }));
  await act(async () => {
    signal();
    signal();
    signal();
    expect(queryNotes).toHaveBeenCalledTimes(1);
    finish({ kind: "noteQuery", rows: [], nextCursor: null });
  });
  expect(queryNotes).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain("Delivery 0");
});

test("chart resolves an unassigned active project, never a future one", async () => {
  const notes = ["in progress", "not started"].map((status,i) => ({
    ...indexed("projects/fallback-"+i+".md","",i),
    properties: { id:"ACME-"+(i+1), status, title:"Assigned "+i, builder:["unknown","pipeline"], assignee:"unassigned" },
  }));
  const source = { ...projects(), queryNotes: async ():Promise<NotePage> => ({kind:"noteQuery",rows:notes,nextCursor:null}) };
  const container = await render(createElement(ProjectChecks, {source,holder:"pipeline",inherited:new Set(notes.map(n=>n.path))}));
  await press(one("project-controller-toggle",container));
  expect(container.textContent).toContain("Assigned 0");
  expect(container.textContent).not.toContain("Assigned 1");
  expect(container.textContent).not.toContain("unassigned");
});

test("expanding the last batch retains keyboard focus and lets readers collapse it", async () => {
  const rows = Array.from({length:6},(_,i)=>indexed("projects/item-"+i+".md","Delivery "+i,i+1));
  const source = { ...projects(), queryNotes: async ():Promise<NotePage> => ({kind:"noteQuery",rows,nextCursor:null}) };
  const container = await render(createElement(ProjectChecks,{source}));
  await press(one("project-controller-toggle",container));
  const control = container.querySelector<HTMLElement>('[aria-label="Show more (1)"]')!;
  await act(async () => { control.focus(); });
  await press(control);
  expect(document.activeElement).toBe(control);
  expect(control.textContent).toContain("Show fewer");
  await press(control);
  expect(control.textContent).toContain("Show more");
});

test("an uninstalled Projects app opens no controller even for a selected project", async () => {
  const source = projects();
  const value = { contextPlugins: { state: "ready", plugins: [{ id: "context-app-projects", enabled: false }] } } as ConsoleData;
  const children = createElement(AppChecks, { source, folder: "projects", project: "projects/item-0/about.md" });
  const container = await render(createElement(ConsoleDataProvider, { value, children }));
  expect(source.queryNotes).not.toHaveBeenCalled();
  expect(container.textContent).toBe("");
});

test("a continuously changing controller can request only one immediate follow-up", async () => {
  let signal = () => {};
  const latest = await projects().queryNotes();
  let calls = 0;
  const source = {
    ...projects(),
    queryNotes: async () => {
      if (++calls < 5) signal();
      return latest;
    },
    subscribe: (listener: () => void) => {
      signal = listener;
      return () => {};
    },
  };
  await render(createElement(ProjectChecks, { source, project: "projects/item-0/about.md" }));
  expect(calls).toBe(2);
});
