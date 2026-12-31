/** @jest-environment jsdom */
import { test, expect, jest } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ConsoleDataProvider } from "../features/console/ConsoleDataContext";
import type { ConsoleData } from "../features/console/types";
import { FolderPage } from "../features/console/files/folderPage/FolderPage";
import { appViews, installedView } from "../features/console/plugins/appViews";
import { projectsPresentation } from "../features/console/plugins/bundledApps";
import { host } from "./projectPage/fixtures";

test.each([
  { state: "loading" },
  { state: "failed", reason: "offline" },
  { state: "ready", plugins: [{ id: "context-app-projects", enabled: false }] },
])("Projects shows raw files without reading the index while unavailable ($state)", async contextPlugins => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const page = host([]);
  const load = jest.spyOn(page.source, "load");
  try {
    await act(async () => root.render(createElement(ConsoleDataProvider, {
      value: { contextPlugins } as unknown as ConsoleData,
      children: createElement(FolderPage, {
        folder: "projects", host: page, rows: [], fallbackTitle: "Projects", compact: false,
        files: createElement("div", null, "raw note"), rule: null, onSelect: () => {},
      }),
    })));
    expect(container.textContent).toContain("raw note");
    expect(load).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});

test("the app registry binds only declared, installed surfaces to the host's views", () => {
  const views = { [projectsPresentation.id]: { list: "rows", controller: "details" } };
  const folder = appViews.folder("projects");
  const controller = appViews.surface(projectsPresentation.id, "controller");
  expect(installedView(undefined, folder, views)).toBe("rows");
  expect(installedView(undefined, controller, views)).toBe("details");
  expect(installedView({ state: "loading" }, controller, views)).toBeUndefined();
  expect(installedView(undefined, appViews.folder("other"), views)).toBeUndefined();
  expect(installedView(undefined, appViews.surface("other", "controller"), views)).toBeUndefined();
  expect(installedView(undefined, folder, { other: { list: "other" } })).toBeUndefined();
});
