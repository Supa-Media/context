/**
 * @jest-environment jsdom
 */

/**
 * The rebuilt Leads and Areas draw what the old ones do, element for element, step by step. It goes when the old ones
 * go (SUPA-542).
 *
 * Sabotage: change a word, a size, a tone, a hint, a face, the order of a column or what a press opens in
 * `PlacesPage.tsx`, `PlaceHead.tsx`, `WorkTable.tsx`, `WorkParts.tsx` or `WorkCard.tsx` and a case fails.
 */
import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { ChartPosition, Face, FolderItem, LeadChart, PeopleCapability, ReadWork } from "@context/sdk/folder";
import { act, createElement, Fragment, useState } from "react";
import { createRoot } from "react-dom/client";
import { projectsRebuilt, projectsViews } from "../screens";
import type { FocusView } from "../screens/logic/useProjectFocus";
import { useProjectFocus } from "../screens/logic/useProjectFocus";
import { forgetProjectViews } from "../screens/logic/viewPreferences";
import type { ProjectItem } from "../screens/logic/projectItem";

const NOW = Date.parse("2026-12-30T17:00:00Z");
beforeEach(() => void jest.spyOn(Date, "now").mockReturnValue(NOW));
afterEach(() => {
  jest.restoreAllMocks();
  document.body.innerHTML = "";
  forgetProjectViews();
  window.localStorage.clear();
});

const seat = (id: string, parent: string | null, title: string, actor: string | null, areas: string[] = []) =>
  ({ id, parent, title, actor, kind: id === "pos-1" ? "human" : "bot", areas }) as unknown as ChartPosition;
const CHART: LeadChart = {
  root: "areas",
  positions: [
    seat("pos-1", null, "Owner", "ada"),
    seat("pos-2", "pos-1", "Kitchen Lead", "oven-bot", ["kitchen"]),
    seat("pos-3", "pos-2", "Menu Writer", "menu-bot"),
    seat("pos-5", "pos-2", "Stock Keeper", "stock-bot"),
    seat("pos-4", "pos-1", "CFO", "till-bot", ["money"]),
  ],
};

const minute = 60000;
const project = (name: string, properties: Record<string, unknown>, more: Partial<ProjectItem> = {}): FolderItem =>
  ({ path: `projects/${name}`, target: `projects/${name}/about.md`, kind: "folder", label: name, title: name, status: "in progress", updatedAt: NOW, properties: { area: "kitchen", owner: "oven-bot", ...properties }, ...more }) as unknown as FolderItem;
const work = (stage: string, part: number, total: number, ago: number, estimate: number, steps = 1): ProjectItem["projectWork"] => ({
  stage,
  diagnosis: { percent: Math.round((part / total) * 100), remaining: total - part, total } as never,
  clocks: Array.from({ length: steps }, (_, at) => ({ step: `step ${at}`, estimate, at: new Date(NOW - ago * minute).toISOString(), active: true })),
});
const ITEMS: readonly FolderItem[] = [
  project("oven", { priority: "p0", assignee: "oven-bot", size: "2×XL" }, { projectWork: work("Build", 1, 400, 21, 10, 2) }),
  project("menu", { priority: "p0", assignee: "menu-bot", estimate: "S · 40 min" }, { projectWork: work("Test", 30, 40, 5, 10) }),
  project("cards", { priority: "p1", assignee: "menu-bot", size: "M" }, { status: "verifying" }),
  project("permit", { priority: "p1", assignee: "menu-bot" }, { status: "blocked" }),
  project("fridge", { priority: "p1", assignee: "stock-bot" }, { status: "blocked", projectWork: work("Build", 5, 40, 0, 400) }),
  project("evening", { assignee: "@lin", owner: "" }),
  project("garden", {}),
  project("till", { area: "money", assignee: "till-bot", priority: "p1" }),
  project("terrace", { area: "", owner: "" }),
  project("rota", { assignee: "menu-bot" }, { status: "done" }),
  project("ovens", { assignee: "oven-bot" }, { status: "parked" }),
];

const people = {
  isName: () => false,
  holderOf: ({ actor }: ChartPosition) => (actor ? { id: actor, name: actor, kind: "bot" } : null),
  Face: ({ holder, size }: { holder: { name: string } | null; size: number }) => createElement("i", { "data-size": size }, holder?.name ?? "nobody"),
} as unknown as PeopleCapability;
const faceOf = (name: string | undefined) => ({ kind: "person", name: name ?? "" }) as unknown as Face;
const readWork = async (bot: string) => ({
  items: [{ task: bot === "menu-bot" ? "projects/menu" : "projects/oven", state: "working", lastProgressAt: bot === "menu-bot" ? NOW - minute : NOW - 20 * minute, endedAt: null }],
});

type Pages = Pick<typeof projectsViews, "Places" | "PlacesHead">;
interface Setting {
  readonly compact: boolean;
  readonly view: FocusView;
  readonly items?: readonly FolderItem[];
  readonly lent?: boolean;
}

/** Everything one version draws and asks for while `steps` are pressed one after another. */
async function walked({ Places, PlacesHead }: Pages, { compact, view, items = ITEMS, lent = true }: Setting, steps: readonly string[]) {
  const asked: string[] = [];
  const read: string[] = [];
  const isDone = (status: string) => status === "done";
  const held = new Set<string>();
  const onMove = () => void asked.push("moved");
  const work = (async (bot: string) => (read.push(bot), readWork(bot))) as unknown as ReadWork;
  function Page() {
    const [openPath, setOpenPath] = useState<string | null>(null);
    const focus = useProjectFocus({ view, items, held, chart: CHART, areaTitled: undefined, isDone, workspaceId: "ws_test", folder: "projects", onMove, ...(lent ? { people } : {}) });
    const places = { focus } as never;
    const onOpen = (item: FolderItem) => (asked.push(`opened ${item.path}`), setOpenPath(item.path));
    return createElement(
      Fragment,
      null,
      focus.trail.length === 0 ? null : createElement(PlacesHead, { places, title: "Projects", compact }),
      createElement(Places, { places, compact, openPath, onOpen, faceOf, ...(lent ? { work } : {}) }),
    );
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
  for (const step of steps) {
    const [id, words = ""] = step.split("=");
    const choices = document.querySelectorAll<HTMLElement>(id === "menu" ? '[role="menuitemradio"]' : `[data-testid="${id}"]`);
    const found = [...choices].find((node) => `${node.getAttribute("aria-label")} ${node.textContent}`.includes(words));
    if (found === undefined) throw new Error(`nothing to press for ${step} among ${[...choices].map((node) => node.getAttribute("aria-label"))}`);
    act(() => void found.dispatchEvent(new MouseEvent("mouseenter")));
    drawn.push(now());
    await act(async () => found.click());
    await settle();
    drawn.push(now());
  }
  act(() => root.unmount());
  box.remove();
  forgetProjectViews();
  window.localStorage.clear();
  return { drawn, asked, read };
}

const KITCHEN = "projects-focus-place=Kitchen lead";
const AWAY = ["projects-focus-parked", "projects-focus-finished", "projects-focus-finished=Hide"];
const SORTS = ["name", "size", "progress", "stage", "activity", "time", "assignee", "owner", "owner"].map((key) => `table-sort-${key}`);
const CASES: [string, Setting, readonly string[], readonly string[]][] = [
  ["every lead, and those put away", { compact: false, view: "leads" }, AWAY, ["Kitchen lead", "No lead", "1 parked"]],
  ["a lead, sorted by each column", { compact: false, view: "leads" }, [KITCHEN, ...SORTS], ["Over 2×", "&lt;1%", "Working", "Quiet", "Idle", "Verifying", "Blocked"]],
  ["a project open, then Other, then a place inside", { compact: false, view: "leads" }, [KITCHEN, "projects-focus-row=Oven", "projects-focus-word=Other", "projects-focus-word=Menu", ...AWAY.slice(1), "projects-focus-up=Kitchen", "projects-focus-word=Menu", "projects-focus-up=Projects"], ["Other 3"]],
  ["a sort kept while finished projects are shown and hidden", { compact: false, view: "leads" }, [KITCHEN, "table-sort-name", "table-sort-name", "projects-focus-finished", "projects-focus-finished=Hide"], ["Hide finished"]],
  ["the switch to another lead", { compact: false, view: "leads" }, [KITCHEN, "projects-focus-word=Menu", "projects-focus-switch", "menu=Stock", "projects-focus-up=Projects", KITCHEN, "projects-focus-switch", "menu=CFO"], ["Switch to"]],
  ["areas", { compact: false, view: "areas" }, ["projects-focus-place=kitchen", ...AWAY], ["No area"]],
  ["a phone", { compact: true, view: "leads" }, [KITCHEN, "projects-focus-row=Permit", ...AWAY, "projects-focus-word=Menu", "projects-focus-back", "projects-focus-back"], ["Lifecycle stage", "Not assigned", "Menu writer", "step 0"]],
  ["a host that lends no faces and no work", { compact: false, view: "leads", lent: false }, [KITCHEN], ["Kitchen lead"]],
  ["a phone of a host that lends neither", { compact: true, view: "leads", lent: false }, [KITCHEN], ["Unknown"]],
  ["no projects", { compact: false, view: "leads", items: [] }, [], ["No active projects"]],
];

test.each(CASES)("%s", async (_name, setting, steps, seen) => {
  const old = await walked(projectsViews, setting, steps);
  for (const words of seen) expect(old.drawn.join("")).toContain(words);
  expect(await walked(projectsRebuilt, setting, steps)).toEqual(old);
});
