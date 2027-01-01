/**
 * @jest-environment jsdom
 */
/**
 * The list and the chart the Areas app draws (`packages/areas/screens`), behind a switch that is on for staff only. The
 * list is flat: every area once, grouped by how its main metric stands, and no row names who holds it. The chart is as it
 * was.
 *
 * Sabotage to try: an area inside another left out, a proposed target judged, "Needs a look" put under On track, a
 * holder's name in a row, or an empty group drawn.
 */
import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { createRoot, type Root } from "react-dom/client";
import { FLAGS } from "@context/shared/src/flags.cjs";
import type { ListNote } from "../../../features/console/files/listBlock/model";
import { REBUILT_AREAS_FLAG, RebuiltAreas, type RebuiltAreasProps } from "../../../features/console/files/folderPage/areas/rebuiltAreas";
import { areaTree } from "../../../features/console/files/folderPage/areas/seat";
import { forgetFolds } from "../../../features/console/files/folderPage/foldMemory";
import { all, one, press, strip } from "../../projectPage/fixtures";

const NOTES: ListNote[] = [
  { path: "areas/about.md", properties: {} },
  { path: "areas/finance/about.md", properties: { owner: "@nora", delegate: "Ledger", metrics: ["Monthly cost, target under $600"] } },
  { path: "areas/finance/payroll/about.md", properties: { owner: "@tess", metrics: ["Payroll run on time"] } },
  { path: "areas/engineering/about.md", properties: { owner: "@tess" } },
  { path: "areas/design/about.md", lede: "How everything looks.", properties: { area: "true" } },
];

let mounted: Root | null = null;
let container: HTMLElement | null = null;

const close = () => {
  if (mounted !== null) act(() => mounted!.unmount());
  mounted = null;
  container?.remove();
};

async function render(view: "list" | "chart", overrides: Partial<RebuiltAreasProps> = {}, notes = NOTES) {
  close();
  const props: RebuiltAreasProps = {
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
    aboutOf: (seat) => notes.find((note) => note.path === seat.about.target)?.lede ?? "",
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
  await act(async () => mounted!.render(createElement(RebuiltAreas, props)));
}

const costs = (value: string): Partial<RebuiltAreasProps> => ({
  readingOf: (seat) => (seat.folder === "areas/finance" ? ({ value, date: "2026-11-23", series: [480, 640] } as never) : undefined),
});
const label = (id: string) => one(id).getAttribute("aria-label");

beforeEach(() => {
  forgetFolds();
  localStorage.clear();
});
afterEach(close);

test("the switch is on for staff only", () => {
  expect(FLAGS[REBUILT_AREAS_FLAG]).toMatchObject({ defaultOn: false, staff: true });
});

/** Each group's title and its rows' folders, top to bottom. */
const groups = () =>
  [...document.querySelectorAll('[data-testid^="area-group-"]')].map((group) => [
    group.getAttribute("data-testid")!.replace("area-group-", ""),
    ...[...group.querySelectorAll('[data-testid^="area-row-areas/"]')].map((row) => row.getAttribute("data-testid")!.replace("area-row-areas/", "")),
  ]);

/** One area in every way a number can stand. */
const EVERY: ListNote[] = [
  { path: "areas/about.md", properties: {} },
  { path: "areas/broken/about.md", properties: { owner: "@nora", metrics: ["Failed plates, target at most 4"] } },
  { path: "areas/below/about.md", properties: { metrics: ["Seats filled, target at least 80"] } },
  { path: "areas/below/good/about.md", properties: { metrics: ["Waste, target under 5", "Compost", "Late stock"] } },
  { path: "areas/below/good/deep/about.md", properties: { metrics: ["Ticket time, target under 12"] } },
  { path: "areas/proposed/about.md", properties: { metrics: ["Open roles · proposed target at most 2"] } },
  { path: "areas/silent/about.md", properties: { metrics: ["Regulars, target at least 10"] } },
  { path: "areas/aimless/about.md", properties: { metrics: ["Visitors"] } },
  { path: "areas/bare/about.md", properties: {} },
  { path: "areas/gone/about.md", properties: { area: "false", metrics: ["Nothing"] } },
];
const VALUES: Record<string, string> = { "areas/broken": "7", "areas/below": "40", "areas/below/good": "4", "areas/below/good/deep": "9", "areas/proposed": "3", "areas/aimless": "12" };
const every: Partial<RebuiltAreasProps> = { readingOf: (seat) => (VALUES[seat.folder] === undefined ? undefined : ({ value: VALUES[seat.folder], date: "2026-11-23", series: [] } as never)) };

describe("the list", () => {
  test("every area is in it once, however deep, grouped by how its main metric stands", async () => {
    for (const compact of [false, true]) {
      await render("list", { ...every, compact }, EVERY);
      expect(groups()).toEqual([
        ["slipping", "below", "broken"],
        ["on-track", "below/good/deep", "below/good"],
        ["not-judged-yet", "aimless", "proposed", "silent"],
        ["no-metric-yet", "bare"],
      ]);
      const titles = [...document.querySelectorAll('[data-testid^="area-group-"]')].map((group) => strip(group.querySelector("h3, [role=heading]")?.textContent));
      expect(titles).toEqual(["Slipping", "On track", "Not judged yet", "No metric yet"]);
    }
  });

  test("a group with nothing in it is not drawn, and nothing folds", async () => {
    await render("list", costs("$420"));
    expect(groups()).toEqual([["on-track", "finance"], ["not-judged-yet", "finance/payroll"], ["no-metric-yet", "design", "engineering"]]);
    expect(document.querySelectorAll('[data-testid^="area-toggle-"]')).toHaveLength(0);
  });

  test("a row says the area's number against its goal, how that stands and how many more it keeps, and names nobody", async () => {
    await render("list", costs("$640"));
    expect(strip(one("area-row-areas/finance").textContent)).toBe("FinanceMonthly cost $640, under $600Needs a look");
    expect(label("area-row-areas/finance")).toContain("Needs a look");
    await render("list", every, EVERY);
    expect(strip(one("area-row-areas/below/good").textContent)).toBe("GoodWaste 4, under 5 · 2 moreOn track");
    expect(strip(one("area-row-areas/below").textContent)).toContain("Under target");
    expect(strip(one("area-row-areas/silent").textContent)).toContain("No readings yet");
    for (const notes of [NOTES, EVERY]) {
      await render("list", { onAssign: () => {} }, notes);
      const said = [...document.querySelectorAll('[data-testid^="area-row-"]')].map((row) => `${row.textContent} ${row.getAttribute("aria-label")}`).join(" ");
      expect(said).not.toMatch(/@nora|@tess|Ledger|No owner/);
    }
  });

  test("an area with no metric says what it is for, where its note says so", async () => {
    await render("list");
    expect(strip(one("area-row-areas/design").textContent)).toBe("DesignHow everything looks.");
    expect(strip(one("area-row-areas/engineering").textContent)).toBe("Engineering");
    expect(label("area-row-areas/engineering")).toBe("Engineering, No metric yet");
  });

  test("the top is the open folder, and counts the areas when it has no number of its own", async () => {
    await render("list");
    expect(strip(one("area-row-root").textContent)).toBe("Supa4 areas");
    await render("list", { compact: true });
    expect(one("area-row-root").querySelector("h3, [role=heading]")?.textContent).toBe("Supa");
  });

  test("a target only proposed is judged against nothing", async () => {
    await render("list", every, EVERY);
    const row = strip(one("area-row-areas/proposed").textContent);
    expect(row).toContain("Target proposed");
    expect(row).not.toMatch(/Needs a look|Under target|On track/);
    expect(label("area-row-areas/proposed")).toContain("target proposed");
  });

  test("a press opens the area and its ••• the menu, never both", async () => {
    const pressed: string[] = [];
    await render("list", { onArea: (folder) => pressed.push(`open ${folder}`), onMenu: (seat, at) => pressed.push(`menu ${seat.folder} ${at === null ? "nowhere" : "here"}`) });
    await press(one("area-row-areas/finance/payroll"));
    await press(one("area-more-areas/finance"));
    await press(one("area-row-root"));
    expect(pressed).toEqual(["open areas/finance/payroll", "menu areas/finance here", "open areas"]);
  });

  test("the area in the side panel is the marked one", async () => {
    await render("list", { selected: "areas/finance" });
    expect(one("area-row-areas/finance").getAttribute("aria-current")).toBe("true");
    expect(one("area-row-areas/engineering").getAttribute("aria-current")).toBeNull();
  });

  test("an area that holds no others asks for none", async () => {
    await render("list", { inside: true, onAdd: () => {}, tree: areaTree("areas/design", "areas", NOTES) });
    expect(strip(document.body.textContent)).not.toContain("sub-area");
    expect(all("area-add")).toHaveLength(0);
  });
});

describe("the chart", () => {
  test("keeps its own folds", async () => {
    const remember = { workspaceId: "ws_test", folder: "areas" };
    await render("chart", { remember });
    expect(all("area-box-areas/finance/payroll")).toHaveLength(0);
  });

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
    expect(strip(document.body.textContent)).not.toContain("one owner");
    expect(all("area-add")).toHaveLength(0);
    await render(view, { onAdd: () => {} }, []);
    expect(all("area-add")).toHaveLength(1);
  }
});
