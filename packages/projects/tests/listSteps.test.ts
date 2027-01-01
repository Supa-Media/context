/**
 * @jest-environment jsdom
 */

/**
 * The List, step by step: what it says and in which order, and what a press or a drop opens and writes. A drop on
 * another project's row is in `listDrop.test.ts`.
 *
 * Sabotage: change a sort, a filter, a drop, a menu or what a press opens in `ProjectList.tsx`, `ListTools.tsx`,
 * `ListProject.tsx` or `ListCells.tsx` and a case fails.
 */
import { afterEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { FileEntry, FolderItem, FolderListSource } from "@context/sdk/folder";
import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { projectsViews } from "../screens";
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

/** Everything the List draws, writes and opens while `steps` are taken one after another: `id=words` pressed, `drag id=words > id=words`, or `width 700`. */
async function walked({ width, items = ITEMS, reader = false, noSource = false }: Setting, steps: readonly string[]) {
  const asked: string[] = [];
  jest.spyOn(window, "open").mockImplementation((url) => (asked.push(`left for ${String(url)}`), null));
  const readBody = async (path: string) => {
    return SHEETS[path] === undefined ? null : { text: SHEETS[path]!, encrypted: false };
  };
  const source = { ...(noSource ? {} : { readBody }), list: async () => ({ notes: [], complete: true }), get: async () => null, load: async () => null } as unknown as FolderListSource;
  const write = (item: FolderItem, key: string, value: string | null) => void asked.push(`wrote ${item.path} ${key}: ${value}`);
  const say = (words: string) => void asked.push(`said ${words}`);
  const page = { sheet: new Map([["CAFE-2", [{ repo: "acme/cafe", number: 12, written: "Menu board" }]]]) } as never;
  let resize: (to: number) => void = () => undefined;
  function Page() {
    const [pageWidth, setPageWidth] = useState(width);
    resize = setPageWidth;
    const [openPath, setOpenPath] = useState<string | null>(null);
    const onOpen = (item: FolderItem) => (asked.push(`opened ${item.path}`), setOpenPath(item.path));
    return createElement(projectsViews.List, {
      page, workspaceId: "ws_test", folder: "projects", items, rows: ROWS, source: noSource ? undefined : source, now: NOW, owners: {} as never, faceOf: (name: string) => ({ kind: "person", name }) as never,
      write: reader ? (null as never) : write, onOpen, pageWidth, statusWords: ["backlog", "to do", "in progress", "done"], doneWords: ["done"], openPath, say, settings: { repos: "acme/cafe" },
    });
  }
  const box = document.createElement("div");
  document.body.appendChild(box);
  const root = createRoot(box);
  const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 20))));
  const now = () => document.body.innerHTML;
  const order = () => [...document.querySelectorAll('[data-testid="folder-row"]')].map((row) => /Oven|Menu|Permit|Fridge|Rota|Terrace|Till|Garden/i.exec(row.textContent!)?.[0]).join(" ");
  await act(async () => root.render(createElement(Page)));
  await settle();
  const drawn = [now()];
  const orders = [order()];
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
    if (order() !== orders.at(-1)) orders.push(order());
  }
  act(() => root.unmount());
  box.remove();
  forgetProjectViews();
  window.localStorage.clear();
  return { drawn, orders, asked };
}

const groupBy = (words: string) => ["projects-group", `menu=${words}`];
const filterBy = (words: string) => ["projects-filter", `menu=${words}`];
const SORTS = ["name", "name", "name", "health", "owner", "assignee"].map((key) => `projects-sort-${key}`);
/** The projects in each order they were shown, top to bottom, and what was written and opened. */
const DID: Record<string, { orders: readonly string[]; asked: readonly string[] }> = {
  "the table, sorted by each column": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Menu Oven Fridge Permit Rota Garden Terrace Till",
      "Oven Menu Permit Fridge Rota Terrace Garden Till",
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Oven Menu Permit Fridge Rota Terrace Garden Till",
      "Oven Menu Permit Fridge Rota Garden Terrace Till",
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
    ],
    asked: [],
  },
  "pull requests: one opens, several ask which": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
    ],
    asked: ["left for https://github.com/acme/cafe/pull/7", "left for https://github.com/acme/till/pull/9", "left for https://github.com/acme/cafe/pull/12", "left for https://github.com/acme/cafe/pull/21"],
  },
  "a project open, then the count filters": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Permit Rota Terrace",
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Garden Terrace",
      "Menu Fridge",
    ],
    asked: ["opened projects/oven"],
  },
  "grouped by each field": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Oven Rota Menu Fridge Permit Terrace Till Garden",
      "Oven Permit Menu Till Garden Fridge Rota Terrace",
      "Oven Menu Permit Rota Terrace Till Garden Fridge",
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
    ],
    asked: [],
  },
  "filtered until nothing matches, then shown again": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Menu Till",
      "",
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Oven Menu",
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
    ],
    asked: [],
  },
  "grouped by status with a count picked": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Oven Rota Menu Fridge Permit Terrace Till Garden",
      "Menu Fridge",
      "",
    ],
    asked: [],
  },
  "a count, a filter, then every project": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Menu Fridge",
      "",
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
    ],
    asked: [],
  },
  "a menu and a sort while the width changes": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Oven Menu Permit Fridge Rota Garden Terrace Till",
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Menu Till",
    ],
    asked: [],
  },
  "dropped by priority": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
    ],
    asked: ["wrote projects/oven priority: p2"],
  },
  "dropped by status and owner": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Oven Rota Menu Fridge Permit Terrace Till Garden",
      "Oven Permit Menu Till Garden Fridge Rota Terrace",
      "Oven Menu Permit Rota Terrace Till Garden Fridge",
    ],
    asked: ["wrote projects/oven status: backlog", "wrote projects/oven status: to do", "wrote projects/oven owner: @bo", "wrote projects/oven area: stock", "wrote projects/oven area: null"],
  },
  "beside a panel": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Oven Permit Menu Till Garden Fridge Rota Terrace",
    ],
    asked: ["opened projects/fridge"],
  },
  "a narrow page as wide as the table": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Oven Rota",
    ],
    asked: [],
  },
  "a phone": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Oven Rota Menu Fridge Permit Terrace Till Garden",
      "Oven Permit",
    ],
    asked: ["opened projects/menu"],
  },
  "somebody who may only read": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Oven Rota Menu Fridge Permit Terrace Till Garden",
    ],
    asked: [],
  },
  "a host that reads no project files": {
    orders: [
      "Oven Menu Fridge Permit Rota Garden Terrace Till",
      "Oven Rota Menu Permit Fridge Terrace Till Garden",
    ],
    asked: [],
  },
  "no projects": {
    orders: [
      "",
    ],
    asked: [],
  },
};
const CASES: [string, Setting, readonly string[], readonly string[]][] = [
  ["the table, sorted by each column", { width: 1280 }, SORTS, ["Build it + Paint it", "Blocked", "Finished"]],
  ["pull requests: one opens, several ask which", { width: 1280 }, ["projects-links=1 PR", "projects-links=4 PRs", "menu=#9", "projects-links=4 PRs", "menu=#12", "projects-links=2 PRs", "menu=#21"], ["Menu board", "Open pull request #7 on GitHub"]],
  ["a project open, then the count filters", { width: 1280 }, ["folder-row=Oven", "projects-count-attention", "projects-count-attention", "projects-count-nopriority", "projects-count-todo"], ["projects-row-open"]],
  ["grouped by each field", { width: 1280 }, [...groupBy("Status"), ...groupBy("Owner"), ...groupBy("Area"), ...groupBy("Priority")], ["No area", "No owner", "Drop a project here"]],
  ["filtered until nothing matches, then shown again", { width: 1280 }, [...filterBy("@bo"), ...filterBy("stalled"), "projects-show-all", ...filterBy("Kitchen"), ...filterBy("Kitchen")], ["Nothing matches the filter."]],
  ["grouped by status with a count picked", { width: 1280 }, [...groupBy("Status"), "projects-count-todo", "projects-count-verifying"], ["Drop a project here"]],
  ["a count, a filter, then every project", { width: 1280 }, ["projects-count-todo", ...filterBy("@ada"), "projects-show-all"], ["Nothing matches the filter."]],
  ["a menu and a sort while the width changes", { width: 1280 }, ["projects-sort-owner", "projects-filter", "width 700", "menu=@bo", "projects-group", "width 1280", "menu=Priority", "width 390", "width 1280"], []],
  ["dropped by priority", { width: 1280 }, ["drag projects-row=Oven > projects-group-head=P2"], []],
  ["dropped by status and owner", { width: 1280 }, [...groupBy("Status"), "drag projects-row=Oven > projects-empty-group", "drag projects-row=Oven > projects-group-head=to do", ...groupBy("Owner"), "drag projects-row=Oven > projects-group-head=@bo", ...groupBy("Area"), "drag projects-row=Oven > projects-group-head=Stock", "drag projects-row=Oven > projects-group-head=No area"], []],
  ["beside a panel", { width: 700 }, ["folder-row=Fridge", ...groupBy("Owner")], ["no crane quote"]],
  ["a narrow page as wide as the table", { width: 820 }, ["projects-count-progress"], []],
  ["a phone", { width: 390 }, ["folder-row=Menu", ...groupBy("Status"), ...filterBy("@ada")], ["Other", "Stalled"]],
  ["somebody who may only read", { width: 1280, reader: true }, ["drag projects-row=Oven > projects-group-head=P1", ...groupBy("Status")], []],
  ["a host that reads no project files", { width: 1280, noSource: true }, groupBy("Status"), ["On track"]],
  ["no projects", { width: 1280, items: [] }, ["projects-count-todo"], ["0 active"]],
];

test.each(CASES)("%s", async (name, setting, steps, seen) => {
  const { drawn, orders, asked } = await walked(setting, steps);
  expect(seen.filter((words) => !drawn.join("").includes(words))).toEqual([]);
  expect({ orders, asked }).toEqual(DID[name]);
});
