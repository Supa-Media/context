/**
 * @jest-environment jsdom
 */

/**
 * The rebuilt List draws what the old one does, element for element, step by step, and asks for the same reads and
 * writes. It goes when the old one goes (SUPA-542).
 *
 * A drop on a row does nothing in either. Sabotage: change a word, a size, a tone, a hint, a column, a drop, a filter or what a press opens in `ProjectList.tsx`,
 * `ListTools.tsx`, `ListProject.tsx` or `ListCells.tsx` and a case fails.
 */
import { afterEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { FileEntry, FolderAppViews, FolderItem, FolderListSource } from "@context/sdk/folder";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { projectsRebuilt, projectsViews } from "../screens";
import { forgetProjectViews } from "../screens/logic/viewPreferences";

const NOW = new Date(2026, 11, 30, 12).getTime();
const DAY = 24 * 60 * 60 * 1000;
afterEach(() => {
  jest.restoreAllMocks();
  document.body.innerHTML = "";
  forgetProjectViews();
  window.localStorage.clear();
});

const project = (name: string, status: string, properties: Record<string, unknown>, daysAgo = 0, kind = "folder"): FolderItem =>
  ({ path: `projects/${name}${kind === "note" ? ".md" : ""}`, target: `projects/${name}`, kind, label: name, title: name, status, updatedAt: NOW - daysAgo * DAY, properties }) as unknown as FolderItem;
const ITEMS: readonly FolderItem[] = [
  project("oven", "in progress", { id: "CAFE-1", priority: "p0", owner: "@ada", assignee: "oven-bot", area: "kitchen", prs: "acme/cafe#7 (new oven)" }),
  project("menu", "to do", { id: "CAFE-2", priority: "p0", owner: "@bo", area: "kitchen", prs: ["acme/cafe#8 (menu words)", "acme/till#9", "#10"] }, 1),
  project("permit", "stalled", { priority: "p1", owner: "@ada", risk: "No permit" }, 2),
  project("fridge", "verifying", { id: "CAFE-4", priority: "p1", owner: "stock-bot", assignee: "@cy", area: "stock", prs: "#11" }, 1),
  project("rota", "in progress", { priority: "p3" }, 9, "note"),
  project("terrace", "", {}, 1),
  project("till", "done", { priority: "p1", owner: "@bo", assignee: "@ada" }, 3),
  project("garden", "parked", { owner: "@cy", prs: "acme/cafe#20, acme/cafe#21" }),
];
const ROWS: readonly FileEntry[] = ITEMS.slice(0, 6).map(({ path, kind }) => ({ kind: kind === "folder" ? "folder" : "file", path, name: path.split("/").pop()!, visibility: "team", inherited: "team", exception: false, readOnly: false }) as FileEntry);
const HEAD = "id,step,type,owner,approvers,state,by,at,approved,note,due\n";
const SHEETS: Record<string, string> = {
  // Above every project: one with no copy of its own has not started, and its row says no step.
  "projects/lifecycle.csv": `${HEAD}a,Say what it is,blocking,Ada,,active,,,,,\n`,
  "projects/oven/lifecycle.csv": `${HEAD}a,Write the brief,blocking,Ada,,done,,,,,\nb,Build it,verification,Ada,,active,,,,,\nc,Paint it,verification,Bo,,active,,,,,\n`,
  "projects/menu/lifecycle.csv": `${HEAD}a,Pick the words,blocking,Bo,Lin,waiting,,,,,\n`,
  "projects/fridge/lifecycle.csv": `${HEAD}a,Order it,blocking,Bo,,blocked,,,,no crane quote,\n`,
};

interface Setting {
  readonly width: number;
  readonly items?: readonly FolderItem[];
  /** May only read. */
  readonly reader?: boolean;
  /** A host with no way to read a project's own files. */
  readonly noSource?: boolean;
}
const event = (kind: string, data: Map<string, string>) =>
  Object.assign(new Event(kind, { bubbles: true, cancelable: true }), {
    dataTransfer: { get types() { return [...data.keys()]; }, setData: (type: string, words: string) => data.set(type, words), getData: (type: string) => data.get(type) ?? "", setDragImage: () => undefined },
  });

/** Everything one version draws, reads, writes and opens while `steps` are taken one after another: `id=words` pressed, `drag id=words > id=words`, or `width 700`. */
async function walked(List: FolderAppViews["List"], { width, items = ITEMS, reader = false, noSource = false }: Setting, steps: readonly string[]) {
  const asked: unknown[] = [];
  jest.spyOn(window, "open").mockImplementation((url) => (asked.push(["left", String(url)]), null));
  const readBody = async (path: string) => {
    asked.push(["read", path]);
    return SHEETS[path] === undefined ? null : { text: SHEETS[path]!, encrypted: false };
  };
  const source = { ...(noSource ? {} : { readBody }), list: async () => ({ notes: [], complete: true }), get: async () => null, load: async () => null } as unknown as FolderListSource;
  const write = (item: FolderItem, key: string, value: string | null) => void asked.push(["write", item.path, key, value]);
  const say = (words: string) => void asked.push(["said", words]);
  const page = { sheet: new Map([["CAFE-2", [{ repo: "acme/cafe", number: 12, written: "Menu board" }]]]) } as never;
  let resize: (to: number) => void = () => undefined;
  function Page() {
    const [pageWidth, setPageWidth] = useState(width);
    resize = setPageWidth;
    const [openPath, setOpenPath] = useState<string | null>(null);
    const onOpen = (item: FolderItem) => (asked.push(["opened", item.path]), setOpenPath(item.path));
    return createElement(List, {
      page, workspaceId: "ws_test", folder: "projects", items, rows: ROWS, source: noSource ? undefined : source, now: NOW, owners: {} as never, faceOf: (name: string) => ({ kind: "person", name }) as never,
      write: reader ? (null as never) : write, onOpen, pageWidth, statusWords: ["backlog", "to do", "in progress", "done"], doneWords: ["done"], openPath, say, settings: { repos: "acme/cafe" },
    });
  }
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
  // One element a line, so a failure names the one that differs.
  const now = () => document.body.innerHTML.replaceAll("><", ">\n<");
  await act(async () => root.render(createElement(Page)));
  await settle();
  const drawn = [now()];
  const find = (at: string) => {
    const [id, words = ""] = at.split("=");
    const choices = [...document.querySelectorAll<HTMLElement>(id === "menu" ? '[role^="menuitem"]' : `[data-testid="${id}"]`)];
    const found = choices.find((node) => `${node.getAttribute("aria-label")} ${node.textContent}`.includes(words));
    if (found === undefined) throw new Error(`no ${at} among ${choices.map((node) => node.textContent)}`);
    return found;
  };
  for (const step of steps) {
    if (step.startsWith("drag ")) {
      const [from, to] = step.slice(5).split(" > ");
      const card = find(from!);
      const place = find(to!);
      const data = new Map<string, string>();
      act(() => void card.dispatchEvent(event("dragstart", data)));
      drawn.push(now());
      act(() => void place.dispatchEvent(event("dragover", data)));
      act(() => void place.dispatchEvent(event("drop", data)));
      act(() => void card.dispatchEvent(event("dragend", data)));
    } else if (step.startsWith("width ")) {
      act(() => resize(Number(step.slice(6))));
    } else {
      const place = find(step);
      act(() => void place.dispatchEvent(new MouseEvent("mouseenter")));
      drawn.push(now());
      await act(async () => place.click());
    }
    await settle();
    drawn.push(now());
  }
  act(() => root.unmount());
  box.remove();
  forgetProjectViews();
  window.localStorage.clear();
  return { drawn, asked };
}

const groupBy = (words: string) => ["projects-group", `menu=${words}`];
const filterBy = (words: string) => ["projects-filter", `menu=${words}`];
const SORTS = ["name", "name", "name", "health", "owner", "assignee"].map((key) => `projects-sort-${key}`);
const CASES: [string, Setting, readonly string[], readonly string[]][] = [
  ["the table, sorted by each column", { width: 1280 }, SORTS, ["Build it + Paint it", "Blocked", "Finished"]],
  ["pull requests: one opens, several ask which", { width: 1280 }, ["projects-links=1 PR", "projects-links=4 PRs", "menu=#9", "projects-links=4 PRs", "menu=#12", "projects-links=2 PRs", "menu=#21"], ["Menu board", "Open pull request #7 on GitHub"]],
  ["a project open, then the count filters", { width: 1280 }, ["folder-row=Oven", "projects-count-attention", "projects-count-attention", "projects-count-nopriority", "projects-count-todo"], ["projects-row-open"]],
  ["grouped by each field", { width: 1280 }, [...groupBy("Status"), ...groupBy("Owner"), ...groupBy("Area"), ...groupBy("Priority")], ["No area", "No owner", "Drop a project here"]],
  ["filtered until nothing matches, then shown again", { width: 1280 }, [...filterBy("@bo"), ...filterBy("stalled"), "projects-show-all", ...filterBy("Kitchen"), ...filterBy("Kitchen")], ["Nothing matches the filter."]],
  ["grouped by status with a count picked", { width: 1280 }, [...groupBy("Status"), "projects-count-todo", "projects-count-verifying"], ["Drop a project here"]],
  ["a count, a filter, then every project", { width: 1280 }, ["projects-count-todo", ...filterBy("@ada"), "projects-show-all"], ["Nothing matches the filter."]],
  ["a menu and a sort while the width changes", { width: 1280 }, ["projects-sort-owner", "projects-filter", "width 700", "menu=@bo", "projects-group", "width 1280", "menu=Priority", "width 390", "width 1280"], []],
  ["dropped by priority", { width: 1280 }, ["drag projects-row=Oven > projects-group-head=P2", "drag projects-row=Oven > folder-row=Permit", "drag projects-row=Oven > folder-row=Till", "drag projects-row=Oven > folder-row=Menu"], []],
  ["dropped by status and owner", { width: 1280 }, [...groupBy("Status"), "drag projects-row=Oven > projects-empty-group", "drag projects-row=Oven > folder-row=Menu", "drag projects-row=Oven > projects-group-head=to do", ...groupBy("Owner"), "drag projects-row=Oven > projects-group-head=@bo", ...groupBy("Area"), "drag projects-row=Oven > projects-group-head=Stock", "drag projects-row=Oven > projects-group-head=No area"], []],
  ["beside a panel", { width: 700 }, ["folder-row=Fridge", ...groupBy("Owner")], ["no crane quote"]],
  ["a narrow page as wide as the table", { width: 820 }, ["projects-count-progress"], []],
  ["a phone", { width: 390 }, ["folder-row=Menu", ...groupBy("Status"), ...filterBy("@ada")], ["Other", "Stalled"]],
  ["somebody who may only read", { width: 1280, reader: true }, ["drag projects-row=Oven > projects-group-head=P1", ...groupBy("Status")], []],
  ["a host that reads no project files", { width: 1280, noSource: true }, groupBy("Status"), ["On track"]],
  ["no projects", { width: 1280, items: [] }, ["projects-count-todo"], ["0 active"]],
];

test.each(CASES)("%s", async (_name, setting, steps, seen) => {
  const old = await walked(projectsViews.List, setting, steps);
  expect(seen.filter((words) => !old.drawn.join("").includes(words))).toEqual([]);
  const rebuilt = await walked(projectsRebuilt.List, setting, steps);
  expect(rebuilt.drawn).toEqual(old.drawn);
  expect(rebuilt.asked).toEqual(old.asked);
  if (steps.some((step) => step.startsWith("drag")) && setting.reader !== true) expect(old.asked.filter((each) => (each as string[])[0] === "write").length).toBeGreaterThan(0);
});
