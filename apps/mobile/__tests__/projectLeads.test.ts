/**
 * @jest-environment jsdom
 */

/**
 * The Projects List's Lead menu (Seyi, 2026-12-26): whose projects a lead's are, worked out from the org chart
 * (`projects/projectLeads.ts`), the menu that picks one (`RankedList.tsx`) and what is remembered (`viewMemory.ts`).
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { FileEntry } from "../features/console/files/types";
import type { ListNote } from "../features/console/files/listBlock/model";
import { folderItems, type FolderItem } from "../features/console/files/folderPage/model";
import { RowExtrasProvider, rowExtras } from "../features/console/files/folderPage/rowExtras";
import { projectLeads, type LeadChart } from "../features/console/files/folderPage/projects/projectLeads";
import type { ProjectFilter } from "../features/console/files/folderPage/projects/projectFilters";
import { RankedList } from "../features/console/files/folderPage/projects/RankedList";
import { forgetPageCache } from "../features/console/files/folderPage/pageCache";
import { CHART_FRESH_MS, CHART_WAIT_MS, forgetLeadCharts, useLeadChart, type LeadChartRead } from "../features/console/files/folderPage/projects/useLeadChart";
import { projectsLook, setProjectsRedesign } from "../features/console/files/folderPage/projectsLook";
import { forgetViews, rememberedProjectsLook, rememberProjectsLook } from "../features/console/files/folderPage/viewMemory";
import type { Position } from "../features/console/settings/organization/projectAuthority";

const NOW = new Date(2026, 11, 5, 12).getTime();
const seat = (id: string, title: string, parent: string | null, actor: string | null, areas: string[]): Position => ({ id, title, parent, actor, kind: "bot", areas });

/** Ada over everyone; Bo over Cy (the shop, and its till) and Di; Eli apart from them. */
const CHART: LeadChart = {
  root: "company/areas",
  positions: [
    seat("pos-1", "Head", null, "ada", [""]),
    seat("pos-2", "Product lead", "pos-1", "bo", ["product"]),
    seat("pos-3", "Shop builder", "pos-2", "cy", ["product/Shop"]),
    seat("pos-4", "Till builder", "pos-2", "di", ["product/Shop/till"]),
    seat("pos-5", "Platform lead", "pos-1", "eli", ["platform"]),
    seat("pos-6", "Night watch", "pos-5", null, ["night"]),
    seat("pos-7", "Idle lead", "pos-1", "fay", ["empty"]),
  ],
};

const note = (name: string, properties: ListNote["properties"]): ListNote => ({ path: `projects/${name}.md`, properties, updatedAt: NOW, heading: name });
const NOTES: ListNote[] = [
  note("whole-path", { status: "in progress", priority: "p1", area: "company/areas/product" }),
  note("short-path", { status: "in progress", priority: "p1", area: "Product/shop" }),
  note("sub-area", { status: "to do", priority: "p2", area: "company/areas/product/Shop/shelves" }),
  note("other-seat", { status: "to do", priority: "p2", area: "company/areas/product/Shop/till" }),
  note("platform-one", { status: "in progress", priority: "p0", area: "platform" }),
  note("at-night", { status: "in progress", priority: "p1", area: "night" }),
  note("finished-one", { status: "finished", area: "platform" }),
  note("no-area", { status: "to do", priority: "p1" }),
  note("unknown-area", { status: "to do", priority: "p1", area: "products" }),
];
const ENTRIES: FileEntry[] = NOTES.map((each) => ({ kind: "file", path: each.path, name: each.path.slice(9), visibility: "team", inherited: "team", exception: false, readOnly: false }));
const ITEMS: FolderItem[] = folderItems("projects", ENTRIES, NOTES).items;

const namesOf = (projects: ReadonlySet<string>) => [...projects].map((path) => path.slice(9, -3)).sort();
const leadsOf = (chart: LeadChart = CHART) => Object.fromEntries(projectLeads(ITEMS, chart).map((lead) => [lead.key, namesOf(lead.projects)]));

describe("whose projects a lead's are", () => {
  // Sabotage: count only a position's own areas and Bo loses the shop's and the till's.
  test("the areas they hold and those of everyone under them", () => {
    expect(leadsOf().bo).toEqual(["other-seat", "short-path", "sub-area", "whole-path"]);
    expect(leadsOf().eli).toEqual(["at-night", "finished-one", "platform-one"]);
  });

  // Sabotage: match by prefix rather than the nearest holder and Cy takes Di's till.
  test("the nearest held area up the path: a sub-area nobody holds is its parent's, one somebody holds is theirs", () => {
    expect(leadsOf().cy).toEqual(["short-path", "sub-area"]);
    expect(leadsOf().di).toEqual(["other-seat"]);
  });

  // Sabotage: let a project fall back to the Areas folder's own holder, or match "products" to "product".
  test("a project with no area, or one nobody holds, is no lead's", () => {
    const everyone = new Set(Object.values(leadsOf()).flat());
    expect(everyone.has("no-area")).toBe(false);
    expect(everyone.has("unknown-area")).toBe(false);
  });

  test("down the chart, without its one top position or a lead with no projects; a vacant position by its id", () => {
    expect(projectLeads(ITEMS, CHART).map((lead) => lead.key)).toEqual(["eli", "pos-6", "bo", "cy", "di"]);
  });

  test("somebody holding two positions is one lead with both positions' projects", () => {
    const chart = { ...CHART, positions: CHART.positions.map((each) => (each.id === "pos-4" ? { ...each, actor: "eli" } : each)) };
    expect(leadsOf(chart).eli).toEqual(["at-night", "finished-one", "other-seat", "platform-one"]);
  });
});

const roots: (() => void)[] = [];
beforeEach(() => {
  setProjectsRedesign(true);
  Object.defineProperty(document.documentElement, "clientWidth", { value: 1280, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 800, configurable: true });
});
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  setProjectsRedesign(null as unknown as boolean);
  projectsLook.redesign = false;
  forgetLeadCharts();
  forgetViews();
  window.localStorage.clear();
});

async function render(node: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(() => act(() => root.unmount()));
  const extras = rowExtras(ITEMS, () => "not-started", () => ({ kind: "nobody" }));
  await act(async () => {
    root.render(
      createElement(SafeAreaProvider, {
        initialMetrics: { frame: { x: 0, y: 0, width: 1280, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } },
        children: createElement(RowExtrasProvider, { extras, children: node }),
      }),
    );
  });
  return container;
}

const NONE: ProjectFilter = { owner: [], status: [], area: [] };
let last: ProjectFilter = NONE;
function List({ chart, start = NONE }: { chart: LeadChart | null; start?: ProjectFilter }) {
  const [filter, setFilter] = useState(start);
  last = filter;
  return createElement(RankedList, {
    items: ITEMS,
    rows: ENTRIES,
    by: "priority",
    filter,
    onState: (next) => setFilter(next.filter),
    now: NOW,
    canWrite: false,
    write: null,
    onOpen: () => undefined,
    pageWidth: 1280,
    doneWords: ["finished"],
    leadChart: chart,
  });
}
const all = (testID: string) => [...document.querySelectorAll<HTMLElement>(`[data-testid="${testID}"]`)];
const words = (testID: string) => all(testID).map((each) => each.textContent?.replace(/\u2066|\u2069/g, "") ?? "");
// A menu button measures itself first, which react-native-web answers on a timer.
const press = (element: Element | undefined) =>
  act(async () => {
    element!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await new Promise((done) => setTimeout(done, 20));
  });
const menuRows = () => [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];

describe("the Lead menu", () => {
  test("no chart, no menu", async () => {
    await render(createElement(List, { chart: null }));
    expect(all("projects-lead")).toHaveLength(0);
    expect(all("folder-row").length).toBeGreaterThan(0);
  });

  // Sabotage: count finished projects and Eli has 3; leave the chips on every project and "2 active" is "8 active".
  test("picking a lead shows their projects and counts, and Everyone brings the rest back", async () => {
    await render(createElement(List, { chart: CHART }));
    expect(words("projects-lead")).toEqual(["Lead: Everyone"]);
    await press(all("projects-lead")[0]);
    expect(menuRows().map((row) => row.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/^Everyone.*All 8 projects/), expect.stringMatching(/^Eli.*2 projects/), expect.stringMatching(/^Night watch.*1 project$/)]));
    await press(menuRows().find((row) => row.textContent?.startsWith("Eli")));
    expect(last).toEqual({ ...NONE, lead: "eli" });
    expect(words("projects-lead")[0]).toContain("Lead: Eli");
    expect(words("folder-row").join(" ")).toMatch(/Platform one/);
    expect(words("folder-row").join(" ")).not.toMatch(/Whole path|No area/);
    expect(words("projects-count-active")).toEqual(["2 active"]);
    // The Filter button's mark is the other filters' alone, and one lead's empty priorities are not drawn.
    expect(words("projects-filter")).toEqual(["Filter"]);
    expect(words("projects-group-head").some((head) => head.endsWith("· 0"))).toBe(false);

    await press(all("projects-lead")[0]);
    await press(menuRows().find((row) => row.textContent?.startsWith("Everyone")));
    expect(last).toEqual(NONE);
    expect(words("projects-count-active")).toEqual(["8 active"]);
  });

  // Sabotage: leave the empty list with its sentence alone and there is no way back to the projects.
  test("a lead with nothing under a chip says so, with the way back to every project", async () => {
    await render(createElement(List, { chart: CHART, start: { ...NONE, lead: "di" } }));
    await press(all("projects-count-nopriority")[0]);
    expect(words("projects-empty")[0]).toMatch(/^Nothing matches the filter/);
    await press(all("projects-show-all")[0]);
    expect(last).toEqual(NONE);
    expect(all("folder-row")).toHaveLength(9);
  });

  test("a lead who has left the chart is Everyone", async () => {
    await render(createElement(List, { chart: CHART, start: { ...NONE, lead: "gone" } }));
    expect(words("projects-lead")).toEqual(["Lead: Everyone"]);
    expect(words("projects-count-active")).toEqual(["8 active"]);
  });
});

test("the lead picked is remembered with the rest of the look", () => {
  const look = { by: "priority" as const, filter: { ...NONE, lead: "bo" } };
  rememberProjectsLook("w1", "projects", look);
  forgetViews();
  expect(rememberedProjectsLook("w1", "projects")).toEqual(look);
  expect(rememberedProjectsLook("w2", "projects").filter.lead).toBeUndefined();
});

describe("reading the chart", () => {
  const seen: string[] = [];
  function Probe({ read, workspaceId, enabled = true }: { read?: LeadChartRead; workspaceId: string; enabled?: boolean }) {
    const { chart, known } = useLeadChart(read, workspaceId, enabled);
    seen.push(`${known ? "known" : "asking"}:${chart?.root ?? "none"}`);
    return null;
  }
  beforeEach(() => void (seen.length = 0));

  // Sabotage: keep one chart for every workspace and the second starts from the first's.
  test("kept for its own workspace", async () => {
    const read: LeadChartRead = async () => CHART;
    await render(createElement(Probe, { read, workspaceId: "w1" }));
    expect([seen[0], seen.at(-1)]).toEqual(["asking:none", "known:company/areas"]);
    seen.length = 0;
    await render(createElement(Probe, { read, workspaceId: "w1" }));
    expect(seen[0]).toBe("known:company/areas");
    seen.length = 0;
    await render(createElement(Probe, { read: () => new Promise<LeadChart>(() => {}), workspaceId: "w2" }));
    expect(seen).toEqual(["asking:none"]);
  });

  test("a refused read leaves the list whole, and a page that isn't the Projects List asks nothing", async () => {
    await render(createElement(Probe, { read: async () => Promise.reject(new Error("no")), workspaceId: "w1" }));
    expect(seen.at(-1)).toBe("known:none");
    let asked = 0;
    await render(createElement(Probe, { read: async () => ((asked += 1), CHART), workspaceId: "w1", enabled: false }));
    expect(asked).toBe(0);
  });

  // Sabotage: key what is kept by workspace alone and the second account sees the first one's chart.
  test("signing out forgets it: the next account, refused, has no chart", async () => {
    await render(createElement(Probe, { read: async () => CHART, workspaceId: "w1" }));
    expect(seen.at(-1)).toBe("known:company/areas");
    roots.pop()!();
    forgetPageCache();
    seen.length = 0;
    await render(createElement(Probe, { read: async () => Promise.reject(new Error("refused")), workspaceId: "w1" }));
    expect(seen[0]).toBe("asking:none");
    expect(seen.at(-1)).toBe("known:none");
    expect(seen.join()).not.toContain("company/areas");
  });

  // Sabotage: keep an answer whatever has been forgotten since it was asked for.
  test("an answer that lands after signing out is dropped", async () => {
    let answer: (chart: LeadChart) => void = () => undefined;
    await render(createElement(Probe, { read: () => new Promise<LeadChart>((done) => (answer = done)), workspaceId: "w1" }));
    forgetPageCache();
    await act(async () => answer(CHART));
    seen.length = 0;
    await render(createElement(Probe, { read: async () => Promise.reject(new Error("refused")), workspaceId: "w1" }));
    expect(seen.join()).not.toContain("company/areas");
  });

  describe("on the clock", () => {
    beforeEach(() => void jest.useFakeTimers());
    afterEach(() => void jest.useRealTimers());
    const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));

    // Sabotage: wait for the answer alone and a read that never answers hides every project.
    test("a slow read holds the list for a moment only, and still counts when it lands", async () => {
      let answer: (chart: LeadChart) => void = () => undefined;
      await render(createElement(Probe, { read: () => new Promise<LeadChart>((done) => (answer = done)), workspaceId: "w1" }));
      await pass(CHART_WAIT_MS - 1);
      expect(seen.at(-1)).toBe("asking:none");
      await pass(1);
      expect(seen.at(-1)).toBe("known:none");
      await act(async () => answer(CHART));
      expect(seen.at(-1)).toBe("known:company/areas");
    });

    // Sabotage: ask on every opening and the gateway reads the whole chart each time.
    test("a recent chart is not asked for again; an old one is", async () => {
      let asked = 0;
      const read: LeadChartRead = async () => ((asked += 1), CHART);
      const open = async () => {
        await render(createElement(Probe, { read, workspaceId: "w1" }));
        roots.pop()!();
      };
      await open();
      await pass(CHART_FRESH_MS - 1);
      await open();
      expect(asked).toBe(1);
      await pass(1);
      await open();
      expect(asked).toBe(2);
    });
  });
});
