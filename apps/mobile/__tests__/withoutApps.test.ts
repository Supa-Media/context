/** @jest-environment jsdom */
/**
 * The console built without the app that keeps the Projects folder. The whole build, with the package really gone, is
 * `.github/workflows/without-app.yml`; this is the quick half of it, and holds the plain files to the real ones' names.
 */
import { expect, jest, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { FolderPage as Page } from "../features/console/files/folderPage/FolderPage";
import { projectsOf } from "../../../packages/organization/screens/app/orgProjects";
import { projectNotesThroughGateway } from "../features/offline/gatewayFolderNotes";
import { host } from "./projectPage/fixtures";

jest.mock("../features/console/plugins/bundledApps", () => jest.requireActual("../features/console/plugins/noApps"));
jest.mock("../features/console/plugins/bundledScreens", () => jest.requireActual("../features/console/plugins/noScreens"));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const plugins = "../features/console/plugins/";

test.each([["bundledApps", "noApps"], ["bundledScreens", "noScreens"], ["bundledEverywhere", "noEverywhere"]])("%s and its plain version name the same things", (real, plain) => {
  expect(Object.keys(jest.requireActual<object>(plugins + plain)).sort()).toEqual(Object.keys(jest.requireActual<object>(plugins + real)).sort());
});

test("no app is on the list, so nothing is bound to its folder", () => {
  const { appViews, projectAppId, projectController, projectList } = jest.requireActual<typeof import("../features/console/plugins/appViews")>(`${plugins}appViews`);
  expect(appViews.settings).toEqual([]);
  expect([projectAppId, projectController, projectList]).toEqual(["", undefined, undefined]);
});

test.each(["projects", "notes"])("the %s folder draws its files", async (folder) => {
  const { FolderPage } = jest.requireActual<{ FolderPage: typeof Page }>("../features/console/files/folderPage/FolderPage");
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(createElement(FolderPage, {
    folder, host: host([]), rows: [], fallbackTitle: folder, compact: false,
    files: createElement("div", null, "the files"), rule: null, onSelect: () => {},
  })));
  expect(container.textContent).toContain("the files");
  act(() => root.unmount());
});

test("the server is not asked for projects, and the org chart says there are none, not that they could not be read", async () => {
  const fetchImpl = jest.fn(async () => new Response());
  const notes = await projectNotesThroughGateway({ mcpEndpoint: "https://gateway.test/mcp", token: async () => "token", fetchImpl });
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(projectsOf(notes, [])).toEqual({ kind: "ready", of: new Map() });
});
