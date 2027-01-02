/**
 * @jest-environment jsdom
 */
/**
 * The list and the chart the Areas app draws (`packages/areas/screens`): where a press goes, what stays folded, and how
 * a number is judged.
 *
 * Sabotage, confirmed: `metricFor` judging a proposed target, the list's top row starting
 * folded, or a phone's top fold hiding its areas.
 */
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { createRoot, type Root } from "react-dom/client";
import type { ListNote } from "../../../features/console/files/listBlock/model";
import { periodBeside } from "../../../features/console/files/folderPage/areas/headline";
import { AreasDrawn, type AreasDrawnProps } from "../../../features/console/files/folderPage/areas/AreasDrawn";
import { areaTree } from "../../../features/console/files/folderPage/areas/seat";
import { forgetFolds } from "../../../features/console/files/folderPage/foldMemory";
import { all, one, press, strip } from "../../projectPage/fixtures";

const NOTES: ListNote[] = [
  { path: "areas/about.md", properties: {} },
  { path: "areas/finance/about.md", properties: { owner: "@nora", delegate: "Ledger", metrics: ["Monthly cost, target under $600"] } },
  { path: "areas/finance/payroll/about.md", properties: { owner: "@tess", metrics: ["Payroll run on time"] } },
  { path: "areas/engineering/about.md", properties: { owner: "@tess" } },
  { path: "areas/design/about.md", properties: { area: "true" } },
];

let mounted: Root | null = null;
let container: HTMLElement | null = null;

const close = () => {
  if (mounted !== null) act(() => mounted!.unmount());
  mounted = null;
  container?.remove();
};

async function render(view: "list" | "chart", overrides: Partial<AreasDrawnProps> = {}, notes = NOTES) {
  close();
  const props: AreasDrawnProps = {
    view,
    inside: false,
    Mail: () => null,
    tree: areaTree("areas", "areas", notes),
    compact: false,
    faceOf: (owner) => (owner === null ? { kind: "nobody" } : ({ kind: "person", name: owner } as never)),
    label: (owner) => owner,
    reach: () => "",
    rootTitle: "Supa",
    readingOf: () => undefined,
    onArea: () => {},
    onMenu: () => {},
    onAdd: null,
    onAssign: null,
    selected: null,
    rootPeeks: true,
    ...overrides,
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  mounted = createRoot(container);
  await act(async () => mounted!.render(createElement(AreasDrawn, props)));
}

const costs = (value: string): Partial<AreasDrawnProps> => ({
  readingOf: (seat) => (seat.folder === "areas/finance" ? ({ value, date: "2026-11-23", series: [480, 640] } as never) : undefined),
});
const label = (id: string) => one(id).getAttribute("aria-label");

beforeEach(() => {
  forgetFolds();
  localStorage.clear();
});
afterEach(close);

test("the time a metric covers follows its name, unless the name already says it", () => {
  expect(periodBeside({ label: "New actives", period: "this week" })).toBe("this week");
  expect(periodBeside({ label: "Net burn", period: "MTD" })).toBe("MTD");
  expect(periodBeside({ label: "Weekly deploys", period: "this week" })).toBe("");
  expect(periodBeside({ label: "Deploys per week", period: "7d" })).toBe("");
  expect(periodBeside({ label: "Returning users", period: "" })).toBe("");
});

describe("the list", () => {
  test("opens with the areas showing and their sub-areas folded, and keeps what is unfolded", async () => {
    const remember = { workspaceId: "ws_test", folder: "areas" };
    await render("list", { remember });
    expect(strip(one("area-row-root").textContent)).toBe("?SupaNo owner · 3 areas");
    expect(all("area-row-areas/finance/payroll")).toHaveLength(0);
    expect(all("area-toggle-areas/engineering")).toHaveLength(0);
    await press(one("area-toggle-areas/finance"));
    expect(all("area-row-areas/finance/payroll")).toHaveLength(1);
    await render("list", { remember });
    expect(all("area-row-areas/finance/payroll")).toHaveLength(1);
    // The chart's folds are its own.
    await render("chart", { remember });
    expect(all("area-box-areas/finance/payroll")).toHaveLength(0);
  });

  test("a row says who holds the area, its number against its goal, and how that stands", async () => {
    await render("list", costs("$640"));
    expect(strip(one("area-row-areas/finance").textContent)).toBe("Finance@nora + Ledger · Monthly cost $640, under $600Needs a look");
    expect(label("area-row-areas/finance")).toContain("@nora + Ledger");
    expect(label("area-row-areas/finance")).toContain("Needs a look");
    await render("list", costs("$420"));
    expect(strip(one("area-row-areas/finance").textContent)).toContain("On track");
    await render("list");
    expect(strip(one("area-row-areas/finance").textContent)).toContain("No readings yet");
    expect(strip(one("area-row-areas/design").textContent)).toBe("?DesignNo ownerNo metric yet");
  });

  test("a target only proposed is judged against nothing", async () => {
    const proposed = NOTES.map((note) => (note.path === "areas/finance/about.md" ? { ...note, properties: { ...note.properties, metrics: ["Monthly cost · proposed target under $600"] } } : note));
    await render("list", {}, proposed);
    expect(strip(one("area-row-areas/finance").textContent)).toContain("No readings yet");
    await render("list", costs("$640"), proposed);
    expect(label("area-row-areas/finance")).toContain("target proposed");
    expect(strip(one("area-row-areas/finance").textContent)).toContain("$640");
    expect(strip(one("area-row-areas/finance").textContent)).toContain("Target proposed");
    expect(strip(one("area-row-areas/finance").textContent)).not.toContain("Needs a look");
  });

  test("a press opens the area and its ••• the menu, never both", async () => {
    const pressed: string[] = [];
    await render("list", { onArea: (folder) => pressed.push(`open ${folder}`), onMenu: (seat, at) => pressed.push(`menu ${seat.folder} ${at === null ? "nowhere" : "here"}`) });
    await press(one("area-row-areas/finance"));
    await press(one("area-more-areas/finance"));
    await press(one("area-row-root"));
    expect(pressed).toEqual(["open areas/finance", "menu areas/finance here", "open areas"]);
  });

  test("the area in the side panel is the marked one", async () => {
    await render("list", { selected: "areas/finance" });
    expect(one("area-row-areas/finance").getAttribute("aria-current")).toBe("true");
    expect(one("area-row-areas/engineering").getAttribute("aria-current")).toBeNull();
  });
});

test("on a phone the top is a heading, and folding it on a computer never hides its areas there", async () => {
  const remember = { workspaceId: "ws_test", folder: "areas" };
  await render("list", { remember });
  await press(one("area-toggle-areas"));
  expect(all("area-row-areas/finance")).toHaveLength(0);
  await render("list", { remember, compact: true });
  expect(all("area-row-areas/finance")).toHaveLength(1);
  expect(one("area-row-root").querySelector("h3, [role=heading]")?.textContent).toBe("Supa");
});

describe("the chart", () => {
  test("says how a number stands in words", async () => {
    await render("chart", costs("$640"));
    expect(strip(one("area-box-areas/finance").textContent)).toContain("$640under $600Needs a look");
    await render("chart", costs("$420"));
    expect(strip(one("area-box-areas/finance").textContent)).toContain("On track");
    expect(one("area-metric", one("area-box-areas/finance")).getAttribute("title")).toContain("Exceeds target");
  });

  test("marks the box whose area is in the side panel", async () => {
    await render("chart", { selected: "areas/finance" });
    const marked = document.querySelectorAll("[aria-current]");
    expect([...marked].map((node) => node.getAttribute("aria-label"))).toEqual([expect.stringContaining("Finance, @nora + Ledger")]);
  });

  test("offers an owner and a new area to somebody who may edit, and to nobody else", async () => {
    const asked: string[] = [];
    await render("chart", { onAdd: (parent) => asked.push(`add ${parent.folder}`), onAssign: (seat) => asked.push(`owner ${seat.folder}`) });
    await press(one("area-assign-areas/design"));
    await press(one("area-add"));
    expect(asked).toEqual(["owner areas/design", "add areas"]);
    await render("chart");
    expect([...all("area-assign-areas/design"), ...all("area-add")]).toHaveLength(0);
  });
});

test("a workspace with no areas is told what one is, and offered the first only if it may be made", async () => {
  for (const view of ["list", "chart"] as const) {
    await render(view, {}, []);
    expect(strip(document.body.textContent)).toContain("No areas yet");
    expect(all("area-add")).toHaveLength(0);
    await render(view, { onAdd: () => {} }, []);
    expect(all("area-add")).toHaveLength(1);
    // Opened from inside an area, what is missing is a sub-area.
    await render(view, { inside: true, onAdd: () => {} }, []);
    expect(strip(document.body.textContent)).toContain("No sub-areas yet");
  }
});
