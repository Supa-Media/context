/**
 * @jest-environment jsdom
 */
/**
 * The side panel the Areas app draws (`packages/areas/screens/AreaPanel.tsx`), behind the same switch as the list and the
 * chart: each change writes the line today's panel writes, and a reader is offered none of them.
 *
 * Sabotage, confirmed: the goal saved without its shape, a second metric dropped on a save, a project attached to no
 * area, or a reader handed the goal's save.
 */
import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { createRoot, type Root } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import type { ListNote } from "../../../features/console/files/listBlock/model";
import type { AreaPanelProps } from "../../../features/console/files/folderPage/areas/AreaPanel";
import { RebuiltPanel } from "../../../features/console/files/folderPage/areas/rebuiltPanel";
import { areaTree } from "../../../features/console/files/folderPage/areas/seat";
import { all, one, press, strip } from "../../projectPage/fixtures";

const about = (properties: ListNote["properties"]): ListNote[] => [
  { path: "areas/about.md", properties: {} },
  { path: "areas/finance/about.md", properties },
  { path: "areas/finance/payroll/about.md", properties: { owner: "@tess", metrics: ["Payroll run on time"] } },
];
const COST = { owner: "@nora", metrics: ["Monthly cost, target under $600", "Invoices late"] };
const project = (name: string, area: string | null, status = "", group: "in-progress" | "done" | null = null) =>
  ({ folder: `projects/${name}`, name, area, owner: null, status, group }) as never;

let mounted: Root | null = null;
let container: HTMLElement | null = null;
let calls: unknown[][] = [];
afterEach(() => {
  if (mounted !== null) act(() => mounted!.unmount());
  mounted = null;
  container?.remove();
  container = null;
  calls = [];
});

async function render(properties: ListNote["properties"] = COST, overrides: Partial<AreaPanelProps> = {}) {
  container ??= document.body.appendChild(document.createElement("div"));
  mounted ??= createRoot(container);
  const said = (name: string) => (...args: unknown[]) => void calls.push([name, ...args]);
  const props: AreaPanelProps = {
    node: areaTree("areas", "areas", about(properties)).areas[0]!,
    width: 320,
    canEdit: true,
    faceOf: () => ({ kind: "nobody" }) as never,
    readingOf: () => undefined,
    onPick: () => said("pick")(),
    onSave: async (_seat, edit) => (said("save")(edit), null),
    tools: { label: (owner: string) => owner } as never,
    parts: { Owner: () => null, Rules: () => null } as never,
    onPeek: said("peek"),
    onOpen: said("open"),
    onClose: said("close"),
    ...overrides,
  };
  const metrics = { frame: { x: 0, y: 0, width: 1440, height: 900 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } };
  await act(async () => mounted!.render(createElement(SafeAreaProvider, { initialMetrics: metrics }, createElement(RebuiltPanel, props))));
}

const saved = () => calls.filter(([name]) => name === "save").map(([, edit]) => edit as { metrics: unknown[]; contributes?: string | null });
const field = () => one("area-panel-goal") as HTMLInputElement;
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void field().dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
}
/** A menu is placed from a measurement, a frame later. */
async function pickFrom(button: string, choice: string) {
  await press(one(button));
  for (let tries = 0; tries < 50 && all(choice).length === 0; tries++) await act(async () => void (await new Promise((done) => setTimeout(done, 10))));
  await press(one(choice));
}

describe("its metrics", () => {
  const THREE = { owner: "@nora", metrics: ["Monthly cost, target under $600", "Invoices late, target at most 2", "Refunds"] };
  const readings: Partial<AreaPanelProps> = { readingOf: (seat) => ({ value: { "Monthly cost": "$420", "Invoices late": "5" }[seat.metrics[0]!.name] ?? "1", date: "2026-11-23", series: [] }) as never };

  test("all of them show, the main one first, each judged by its own goal", async () => {
    await render(THREE, readings);
    const panel = strip(one("area-panel").textContent);
    expect(strip(one("area-panel-metric").textContent)).toBe("Monthly cost");
    expect(strip(one("area-panel-status").textContent)).toBe("On track");
    expect(strip(one("area-panel-other-invoices late").textContent)).toBe("Invoices late5, at most 2Needs a look");
    expect(strip(one("area-panel-other-refunds").textContent)).toBe("Refunds1");
    expect(panel.indexOf("Monthly cost")).toBeLessThan(panel.indexOf("Invoices late"));
    expect(panel.indexOf("Invoices late")).toBeLessThan(panel.indexOf("Refunds"));
  });

  test("another is made the main one, and none is lost", async () => {
    await render(THREE, readings);
    await pickFrom("area-panel-other-more-invoices late", "area-panel-other-main-invoices late");
    expect(saved()).toHaveLength(1);
    expect(saved()[0]!.metrics).toMatchObject([{ name: "Invoices late", target: "at most 2" }, { name: "Monthly cost", target: "under $600" }, { name: "Refunds" }]);
    expect(saved()[0]).toMatchObject({ owner: "@nora" });
  });

  test("one is taken off, and only that one", async () => {
    await render(THREE, readings);
    await pickFrom("area-panel-other-more-invoices late", "area-panel-other-off-invoices late");
    expect(saved()[0]!.metrics).toMatchObject([{ name: "Monthly cost" }, { name: "Refunds" }]);
    expect(saved()[0]!.metrics).toHaveLength(2);
  });

  test("another is added beside them, where there is a main one already", async () => {
    await render(THREE, { ...readings, onPick: (seat, how) => void calls.push(["pick", seat.folder, how]) });
    await press(one("area-panel-metric-add"));
    await press(one("area-panel-pick"));
    expect(calls).toEqual([["pick", "areas/finance", "add"], ["pick", "areas/finance", undefined]]);
    await render({ owner: "@nora" });
    expect(all("area-panel-metric-add")).toHaveLength(0);
  });

  test("a reader sees them all and changes none", async () => {
    await render(THREE, { ...readings, canEdit: false, onPick: undefined });
    expect(all("area-panel-other-refunds")).toHaveLength(1);
    expect(document.querySelectorAll('[data-testid^="area-panel-other-more-"]')).toHaveLength(0);
    expect(all("area-panel-metric-add")).toHaveLength(0);
  });
});

test("it says what the area is for, and nothing where its note says nothing", async () => {
  await render(COST, { aboutOf: () => "Spending stays inside what we agreed." });
  expect(strip(one("area-panel-about").textContent)).toBe("Spending stays inside what we agreed.");
  await render(COST, { aboutOf: () => "" });
  expect(all("area-panel-about")).toHaveLength(0);
  await render();
  expect(all("area-panel-about")).toHaveLength(0);
});

test("who is responsible is handed in, and drawn under that word", async () => {
  await render(COST, { parts: { Owner: () => createElement("i", null, "Head of money"), Rules: () => null } as never });
  const panel = strip(one("area-panel").textContent);
  expect(panel).toContain("ResponsibleHead of money");
});

describe("the number and its goal", () => {
  test("a typed goal keeps its shape, and the area's other metric", async () => {
    await render();
    expect(strip(one("area-panel-goal-shape").textContent)).toContain("At most");
    expect(field().value).toBe("$600");
    await type("$500");
    expect(saved()).toHaveLength(1);
    expect(saved()[0]!.metrics).toMatchObject([{ name: "Monthly cost", target: "at most $500" }, { name: "Invoices late" }]);
  });

  test("another shape is saved with the same number", async () => {
    await render();
    await pickFrom("area-panel-goal-shape", "area-panel-goal-shape-at-least");
    expect(saved().at(-1)!.metrics[0]).toMatchObject({ target: "at least $600" });
  });

  test("a goal left as it was writes nothing", async () => {
    await render();
    await type("$600");
    expect(saved()).toEqual([]);
  });

  test("a proposed goal is agreed here, and is not judged before that", async () => {
    await render({ owner: "@nora", metrics: ["Monthly cost · proposed target under $600"] }, { readingOf: () => ({ value: "$700", date: "2026-11-23", series: [] }) as never });
    expect(all("area-panel-status")).toHaveLength(0);
    await press(one("area-panel-agree"));
    expect(saved()[0]!.metrics).toEqual([{ name: "Monthly cost", target: "under $600" }]);
  });

  test("an area with no metric says so and offers one", async () => {
    await render({ owner: "@nora" });
    expect(strip(one("area-panel-metric").textContent)).toBe("No metric yet");
    await press(one("area-panel-pick"));
    expect(calls).toEqual([["pick"]]);
  });
});

test("the word it already has writes nothing", async () => {
  await render();
  await pickFrom("area-panel-contribution", "area-panel-contribution-none");
  expect(saved()).toEqual([]);
});

test("how it helps the objective is picked", async () => {
  await render();
  await pickFrom("area-panel-contribution", "area-panel-contribution-drives");
  expect(saved().at(-1)!.contributes).toBe("drives");
  expect(saved().at(-1)!.contributes).toBe("drives");
});

test("the word it has is taken back", async () => {
  await render({ ...COST, contributes: "drives" });
  await pickFrom("area-panel-contribution", "area-panel-contribution-none");
  expect(saved().at(-1)!.contributes).toBeNull();
});

describe("its projects", () => {
  const tools = {
    projects: { inProgress: [project("ledger", "areas/finance", "in progress", "in-progress")], notStarted: [], other: [], done: [project("audit", "areas/finance", "done", "done")] },
    choices: [project("lease", null)],
    open: (folder: string) => void calls.push(["project", folder]),
    attach: async (each: { folder: string }, area: string | null) => (calls.push(["attach", each.folder, area]), null),
  } as unknown as NonNullable<AreaPanelProps["projects"]>;

  test("one is opened, attached and taken off", async () => {
    await render(COST, { projects: tools });
    await press(one("area-panel-project-projects/ledger"));
    await pickFrom("area-panel-attach", "area-panel-attach-projects/lease");
    await pickFrom("area-panel-project-more-projects/ledger", "area-panel-detach-projects/ledger");
    expect(calls).toEqual([["project", "projects/ledger"], ["attach", "projects/lease", "areas/finance"], ["attach", "projects/ledger", null]]);
  });

  test("finished ones wait behind their count", async () => {
    await render(COST, { projects: tools });
    expect(all("area-panel-project-projects/audit")).toHaveLength(0);
    await press(one("area-panel-projects-rest"));
    expect(all("area-panel-project-projects/audit")).toHaveLength(1);
  });
});

test("an area inside it is not listed here, Open area opens this one, and Escape closes", async () => {
  await render();
  expect(all("area-panel-sub-areas/finance/payroll")).toHaveLength(0);
  expect(strip(one("area-panel").textContent)).not.toContain("Sub-areas");
  await press(one("area-panel-open"));
  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  expect(calls).toEqual([["open", "areas/finance"], ["close"]]);
});

test("Escape on an open box over the panel leaves the panel", async () => {
  const projects = { projects: { inProgress: [], notStarted: [], other: [], done: [] }, choices: [project("lease", null)], open: () => {}, attach: async () => null };
  await render(COST, { projects: projects as never });
  await press(one("area-panel-attach"));
  for (let tries = 0; tries < 50 && all("area-panel-attach-projects/lease").length === 0; tries++) await act(async () => void (await new Promise((done) => setTimeout(done, 10))));
  await act(async () => void one("area-panel-attach-projects/lease").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  expect(calls).toEqual([]);
});

test("a save that failed says why, until another area is shown", async () => {
  await render(COST, { onSave: async () => "Someone else changed this." });
  await type("$500");
  expect(one("area-panel").textContent).toContain("Someone else changed this.");
  await render(COST, { node: areaTree("areas", "areas", about(COST)).areas[0]!.areas[0]! });
  expect(one("area-panel").textContent).not.toContain("Someone else changed this.");
});

const NO_PROJECTS = { projects: { inProgress: [], notStarted: [], other: [], done: [] }, choices: [], open: () => {}, faceOf: () => ({ kind: "nobody" }) as never };

test("its routines are the new ones", async () => {
  const routines = { area: "areas/finance", root: "areas", areaName: "Finance", routines: [], budget: { bot: "Ledger", used: 0, cap: null }, pulse: [], canEdit: true, now: 0, draftOf: () => null, create: async () => null, hasBot: true, open: () => {} };
  await render(COST, { routines });
  // Only the new section's button says "Add a routine".
  expect(one("area-panel-routine-add").textContent).toBe("Add a routine");
});

test("a reader is offered no change", async () => {
  await render(COST, { canEdit: false, onPick: undefined, projects: NO_PROJECTS });
  expect(strip(one("area-panel-goal").textContent)).toBe("At most $600");
  expect(one("area-panel-goal").tagName).not.toBe("INPUT");
  expect(all("area-panel-projects")).toHaveLength(1);
  for (const id of ["area-panel-goal-shape", "area-panel-pick", "area-panel-contribution", "area-panel-attach"]) expect(all(id)).toHaveLength(0);
  await render({ owner: "@nora", metrics: ["Monthly cost · proposed target under $600"] }, { canEdit: false, onPick: undefined });
  expect(all("area-panel-proposed")).toHaveLength(1);
  expect(all("area-panel-agree")).toHaveLength(0);
});

test("the top of the page is not opened from here, and has no projects or objective of its own", async () => {
  await render(COST, { top: "Supa", projects: NO_PROJECTS });
  expect(one("area-panel").textContent).toContain("Supa");
  for (const id of ["area-panel-open", "area-panel-projects", "area-panel-contribution"]) expect(all(id)).toHaveLength(0);
});
