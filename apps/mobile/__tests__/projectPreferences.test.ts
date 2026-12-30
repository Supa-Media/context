/** @jest-environment jsdom */
import { afterEach, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { folderItems } from "../features/console/files/folderPage/model";
import { forgetViews, rememberedView, rememberView } from "../features/console/files/folderPage/viewMemory";
import { forgetProjectViews, rememberedFocus, rememberedProjectsLook, rememberFocus } from "../features/console/files/folderPage/projects/viewPreferences";
import { useProjectsPage } from "../features/console/files/folderPage/projects/useProjectsPage";
import { useProjectFocus } from "../features/console/files/folderPage/projects/useProjectFocus";
import { LEADS_CHART, LEADS_FILES } from "../features/e2e/projects/leadsSeed";
import { projectsStore } from "../features/e2e/projects/projectsStore";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  forgetViews();
  forgetProjectViews();
  localStorage.clear();
});

test("legacy view and focus keys keep working until a person changes the selection", () => {
  const key = (name: string) => [name, "one", "projects"].join("\u001f");
  const view = key("context.folderView");
  const focus = key("context.projectsFocus");
  localStorage.setItem(view, "board");
  localStorage.setItem(focus, '["first",2]');
  expect(rememberedView("one", "projects")).toBe("board");
  expect(rememberedFocus("one", "projects")).toEqual(["first"]);
  expect(localStorage.getItem(view)).toBe("board");
  expect(localStorage.getItem(focus)).toBe('["first",2]');
  rememberView("one", "projects", "areas");
  rememberFocus("one", "projects", ["second"]);
  expect(JSON.parse(localStorage.getItem(view)!)).toEqual({ version: 1, value: "areas" });
  expect(JSON.parse(localStorage.getItem(focus)!)).toEqual({ version: 1, value: ["second"] });
  forgetViews();
  forgetProjectViews();
  expect(rememberedFocus("one", "projects")).toEqual(["second"]);
  expect(rememberedView("one", "projects")).toBe("areas");
});

test("group and focus stay in their own workspace and folder on a mounted page", async () => {
  const root = createRoot(document.createElement("div"));
  const store = projectsStore({ canWrite: false, files: LEADS_FILES });
  const notes = (await store.source.load("projects", { complete: true } as never))!.notes;
  const items = folderItems("projects", store.listing("projects").entries, notes).items;
  let page!: ReturnType<typeof useProjectsPage>;
  let focus!: ReturnType<typeof useProjectFocus>;
  function Page({ workspaceId, folder }: { workspaceId: string | null; folder: string }) {
    page = useProjectsPage(workspaceId, folder);
    focus = useProjectFocus({
      workspaceId, folder, items, held: new Set(), view: "leads", chart: LEADS_CHART, areaTitled: undefined,
      isDone: () => false, onMove: () => {},
    });
    return null;
  }
  const draw = (workspaceId: string | null, folder = "projects") =>
    act(() => root.render(createElement(Page, { workspaceId, folder })));
  try {
    draw("one");
    act(() => {
      page.choose({ ...page.look, by: "area" });
      focus.open(["pos-2"]);
    });
    expect(focus.trail.map(place => place.id)).toEqual(["pos-2"]);
    expect(rememberedProjectsLook("one", "projects").by).toBe("area");
    for (const workspace of ["two", null]) {
      draw(workspace);
      expect(page.look.by).toBe("priority");
      expect(focus.trail).toEqual([]);
    }
    draw("one", "other");
    expect(page.look.by).toBe("priority");
    expect(focus.trail).toEqual([]);
    draw("one");
    expect(page.look.by).toBe("area");
    expect(focus.trail.map(place => place.id)).toEqual(["pos-2"]);
  } finally {
    act(() => root.unmount());
  }
});
