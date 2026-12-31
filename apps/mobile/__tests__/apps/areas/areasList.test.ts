/**
 * @jest-environment jsdom
 */

/**
 * THE AREAS LIST DRAWS THE OPEN FOLDER AS ITS ROOT AND NESTS EVERYTHING UNDER IT.
 *
 * The owner's approved mock (2026-12-10): a top row for the open folder,
 * sub-areas nested under it and folded. Each area row is two lines on the left,
 * its name with ` · Owner` in muted words and its one metric beneath it, and on
 * the right its status in words ("On track", "Under target", "Needs a look"),
 * with ⋯ on hover. No owner face, no sub-area count, no projects column, no
 * trend or period tag on a row: those are in the side panel. The properties
 * with teeth: the root row carries the workspace's name, a sub-area indents
 * deeper than its parent, the metric is drawn with its goal and its verdict on
 * the hover tip, the status words follow the verdict, and an area with no metric
 * says so and shows no status.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { createRoot, type Root } from "react-dom/client";
import type { ListNote } from "../../../features/console/files/listBlock/model";
import { AreasList, type AreasListProps } from "../../../features/console/files/folderPage/areas/AreasList";
import { areaTree } from "../../../features/console/files/folderPage/areas/seat";
import { AreasChart, type AreasChartProps } from "../../../features/console/files/folderPage/areas/AreasChart";
import { forgetFolds } from "../../../features/console/files/folderPage/foldMemory";
import { periodBeside } from "../../../features/console/files/folderPage/areas/headline";
import { all, one, press, strip, unmountAll } from "../../projectPage/fixtures";

const ROOT = "areas";

const AREAS: ListNote[] = [
  { path: "areas/about.md", properties: {} },
  { path: "areas/finance/about.md", properties: { owner: "@nora", modes: ["Visionary", "Manager"], metrics: ["Monthly cost, target under $600"] } },
  { path: "areas/finance/budget.md", properties: {} },
  { path: "areas/finance/payroll/about.md", properties: { metrics: ["Payroll run on time"] } },
  { path: "areas/engineering/about.md", properties: { owner: "@tess", delegate: "Claude", modes: ["Doer"] } },
  { path: "areas/engineering/on-call.md", properties: {} },
  { path: "areas/design/brand.md", properties: {} },
  { path: "areas/people/about.md", properties: { area: "false" } },
  { path: "areas/people/tess.md", properties: { holder: "@tess", kind: "person", phone: "+1 555 010 0177", email: "tess@example.com", delegation: "Tex" } },
];

/** The fixture plus what the list tests need: a CSV, a page, a plain folder of two notes, and five files in design. */
const NOTES: ListNote[] = [
  ...AREAS,
  { path: "areas/finance/ledger.csv", properties: {} },
  { path: "areas/finance/home.page.md", properties: {} },
  { path: "areas/finance/receipts/jan.md", properties: {} },
  { path: "areas/finance/receipts/feb.md", properties: {} },
  { path: "areas/design/one.md", properties: {} },
  { path: "areas/design/two.md", properties: {} },
  { path: "areas/design/three.md", properties: {} },
  { path: "areas/design/four.md", properties: {} },
];

let mounted: Root | null = null;
let container: HTMLElement | null = null;

async function render(overrides: Partial<AreasListProps> = {}, notes: ListNote[] = NOTES) {
  const props: AreasListProps = {
    tree: areaTree(ROOT, ROOT, notes),
    compact: false,
    faceOf: (owner) => (owner === null ? { kind: "nobody" } : ({ kind: "person", name: owner } as never)),
    label: (owner) => owner,
    reach: () => "",
    rootTitle: "Supa",
    readingOf: () => undefined,
    onOpen: () => {},
    onMenu: () => {},
    ...overrides,
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  mounted = createRoot(container);
  await act(async () => {
    mounted!.render(createElement(AreasList, props));
  });
  await act(async () => {});
}

beforeEach(() => {
  mounted = null;
  container = null;
  forgetFolds();
  localStorage.clear();
});

afterEach(() => {
  if (mounted !== null) {
    act(() => mounted!.unmount());
    mounted = null;
  }
  container?.remove();
  unmountAll();
});

const depthOf = (node: HTMLElement) => Number(node.getAttribute("data-depth"));

describe("the Areas List", () => {
  test("the top row is the open folder, drawn with the workspace's name", async () => {
    await render();
    const top = one("area-row-root");
    expect(strip(top.textContent)).toContain("Supa");
    expect(depthOf(top)).toBe(0);
    expect(all("area-row-areas")).toHaveLength(0);
  });

  test("the top row opens the seat menu for the open folder, not navigation, and draws no ⋯", async () => {
    const menus: string[] = [];
    const opened: string[] = [];
    await render({ onMenu: (seat) => menus.push(seat.folder), onOpen: (path) => opened.push(path) });
    // The prototype's top row has no ⋯ (the owner, 2026-11-24); its own press is the menu.
    expect(all("area-more-areas")).toHaveLength(0);
    await press(one("area-row-root"));
    expect(menus).toEqual([ROOT]);
    expect(opened).toEqual([]);
    // A sub-area's ⋯ still opens its menu.
    await press(one("area-more-areas/finance"));
    expect(menus).toEqual([ROOT, "areas/finance"]);
  });

  test("a sub-area sits one level deeper than the top row, and a sub-area of it deeper still", async () => {
    await render();
    await press(one("area-toggle-areas/finance"));
    const finance = one("area-row-areas/finance");
    const payroll = one("area-row-areas/finance/payroll");
    expect(depthOf(finance)).toBe(1);
    expect(depthOf(payroll)).toBe(2);
    expect(depthOf(payroll)).toBeGreaterThan(depthOf(finance));
    expect(parseInt(payroll.style.paddingLeft, 10)).toBeGreaterThan(parseInt(finance.style.paddingLeft, 10));
  });

  test("a row draws no notes or folders count: they live in the side panel", async () => {
    await render();
    expect(all("area-notes-areas/design")).toHaveLength(0);
    expect(all("area-notes-areas/finance")).toHaveLength(0);
    expect(all("area-file-areas/design/brand.md")).toHaveLength(0);
  });

  test("the row draws no sub-area count: the chevron alone says an area has sub-areas", async () => {
    await render();
    expect(all("area-inside-areas/finance")).toHaveLength(0);
    expect(all("area-toggle-areas/finance")).toHaveLength(1);
    expect(all("area-toggle-areas/design")).toHaveLength(0);
  });

  test("a value is drawn against its goal in words on the metric line, with its verdict on the hover tip and no trend", async () => {
    // Finance's Monthly cost is $640 against "under $600": a broken limit.
    await render({ readingOf: (seat) => (seat.folder === "areas/finance" ? { value: "$640", date: "2026-11-23", series: [480, 560, 640] } : undefined) });
    const finance = one("area-row-areas/finance");
    expect(strip(finance.textContent)).toContain("Monthly cost · $640, under $600");
    expect(one("area-metric", finance).getAttribute("title")).toContain("Needs a look");
    expect(all("area-trend", finance)).toHaveLength(0);
  });

  test("the row's status words follow the verdict: On track, Under target, Needs a look, and nothing without a metric", async () => {
    const reading = (value: string) =>
      ({
        readingOf: (seat: { folder: string }) => (seat.folder === "areas/finance" ? { value, date: "2026-11-23", series: [value] } : undefined),
      }) as Partial<AreasListProps>;
    await render(reading("$420"));
    expect(strip(one("area-row-areas/finance").textContent)).toContain("On track");
    act(() => mounted!.unmount());
    container?.remove();
    await render(reading("$640"));
    expect(strip(one("area-row-areas/finance").textContent)).toContain("Needs a look");
    // Design names no metric: no status, and the metric line says so.
    const design = strip(one("area-row-areas/design").textContent);
    expect(design).toContain("No metric yet");
    expect(design).not.toContain("On track");
    expect(design).not.toContain("Needs a look");
    expect(design).not.toContain("Under target");
  });

  test("a value past its limit says Exceeds target on its hover tip", async () => {
    await render({ readingOf: (seat) => (seat.folder === "areas/finance" ? { value: "$420", date: "2026-11-23", series: [480, 420] } : undefined) });
    expect(one("area-metric", one("area-row-areas/finance")).getAttribute("title")).toContain("Exceeds target");
  });

  test("a metric with no reading yet shows its name and goal, with no placeholder and no verdict", async () => {
    await render();
    const finance = strip(one("area-row-areas/finance").textContent);
    expect(finance).toContain("Monthly cost · under $600");
    expect(finance).not.toContain("No data");
    expect(finance).not.toContain("target");
    expect(all("area-trend", one("area-row-areas/finance"))).toHaveLength(0);
  });

  test("an unowned area draws no owner face and no owner words after its name", async () => {
    await render();
    const design = one("area-row-areas/design");
    expect(all("owner-face-nobody", design)).toHaveLength(0);
    expect(all("area-owner", design)).toHaveLength(0);
    expect(strip(design.textContent)).not.toContain("·");
    // An owned area names its owner after its name, in the same line.
    expect(strip(one("area-row-areas/finance").textContent)).toContain("Finance · @nora");
  });

  test("on open only the top level is unfolded: areas show, their sub-areas wait for the chevron", async () => {
    await render();
    expect(all("area-row-areas/finance")).toHaveLength(1);
    expect(one("area-toggle-areas").getAttribute("aria-expanded")).toBe("true");
    expect(one("area-toggle-areas/finance").getAttribute("aria-expanded")).toBe("false");
    expect(all("area-row-areas/finance/payroll")).toHaveLength(0);
  });

  test("a chevron shows only on an area with sub-areas, and unfolds and folds them", async () => {
    await render();
    expect(all("area-toggle-areas/engineering")).toHaveLength(0);
    await press(one("area-toggle-areas/finance"));
    expect(all("area-row-areas/finance/payroll")).toHaveLength(1);
    await press(one("area-toggle-areas/finance"));
    expect(all("area-row-areas/finance/payroll")).toHaveLength(0);
    expect(all("area-row-areas/finance")).toHaveLength(1);
  });

  describe("what a viewer unfolds is kept for them (the owner, 2026-11-26)", () => {
    const remember = { workspaceId: "ws_test", folder: ROOT };
    const remount = async (overrides: Partial<AreasListProps>) => {
      act(() => mounted!.unmount());
      container?.remove();
      await render(overrides);
    };

    test("an area unfolded in the List is still unfolded after the page is opened again", async () => {
      await render({ remember });
      await press(one("area-toggle-areas/finance"));
      await remount({ remember });
      expect(all("area-row-areas/finance/payroll")).toHaveLength(1);
      // Folding it again is kept too.
      await press(one("area-toggle-areas/finance"));
      await remount({ remember });
      expect(all("area-row-areas/finance/payroll")).toHaveLength(0);
    });

    test("it survives a reload, kept per workspace and folder", async () => {
      await render({ remember });
      await press(one("area-toggle-areas/finance"));
      forgetFolds();
      await remount({ remember });
      expect(all("area-row-areas/finance/payroll")).toHaveLength(1);
      await remount({ remember: { workspaceId: "ws_other", folder: ROOT } });
      expect(all("area-row-areas/finance/payroll")).toHaveLength(0);
    });

    test("without a place to keep it, a fresh page starts folded as before", async () => {
      await render();
      await press(one("area-toggle-areas/finance"));
      await remount({});
      expect(all("area-row-areas/finance/payroll")).toHaveLength(0);
    });

    test("the Chart keeps its own unfolded areas, apart from the List's", async () => {
      const chartProps: AreasChartProps = {
        tree: areaTree(ROOT, ROOT, NOTES),
        rootTitle: "Supa",
        compact: false,
        faceOf: () => ({ kind: "nobody" }) as never,
        label: (owner) => owner,
        reach: () => "",
        onOpen: () => {},
        readingOf: () => undefined,
        onMenu: () => {},
        onAdd: null,
        onAssign: null,
        remember,
      };
      const chart = async () => {
        if (mounted !== null) act(() => mounted!.unmount());
        container?.remove();
        container = document.createElement("div");
        document.body.appendChild(container);
        mounted = createRoot(container);
        await act(async () => mounted!.render(createElement(AreasChart, chartProps)));
      };
      await chart();
      expect(all("area-box-areas/finance/payroll")).toHaveLength(0);
      await press(one("area-fold-areas/finance"));
      await chart();
      expect(all("area-box-areas/finance/payroll")).toHaveLength(1);
      // The List was never unfolded, so it still opens folded.
      await remount({ remember });
      expect(all("area-row-areas/finance/payroll")).toHaveLength(0);
    });
  });

  describe("the Chart's cards (the owner, 2026-11-26)", () => {
    const DEEP: ListNote[] = [...NOTES, { path: "areas/finance/payroll/taxes/about.md", properties: { owner: "@nora", metrics: ["Late filings, target 0"] } }];
    const chartOf = async (notes: ListNote[], overrides: Partial<AreasChartProps> = {}) => {
      if (mounted !== null) act(() => mounted!.unmount());
      container?.remove();
      const props: AreasChartProps = {
        tree: areaTree(ROOT, ROOT, notes),
        rootTitle: "Supa",
        compact: false,
        faceOf: (owner) => (owner === null ? { kind: "nobody" } : ({ kind: "person", name: owner } as never)),
        label: (owner) => owner,
        reach: () => "",
        onOpen: () => {},
        readingOf: () => undefined,
        onMenu: () => {},
        onAdd: null,
        onAssign: null,
        ...overrides,
      };
      container = document.createElement("div");
      document.body.appendChild(container);
      mounted = createRoot(container);
      await act(async () => mounted!.render(createElement(AreasChart, props)));
    };
    const withNora = DEEP.map((note) =>
      note.path === "areas/finance/payroll/about.md" ? { ...note, properties: { ...note.properties, owner: "@nora" } } : note,
    );

    test("a sub-area's box names its metric beside the value, so a bare 7 of 50 never stands alone", async () => {
      await chartOf(withNora, { readingOf: (seat) => (seat.folder === "areas/finance/payroll" ? { value: "7", date: "2026-11-23", series: [7] } : undefined) });
      await press(one("area-fold-areas/finance"));
      const payroll = one("area-box-areas/finance/payroll");
      expect(strip(one("area-metric-name", payroll).textContent)).toBe("Payroll run on time");
      expect(strip(one("area-metric-value", payroll).textContent)).toBe("7");
    });

    test("the verdict is the value's colour, its words only on the hover tip and to a screen reader", async () => {
      await chartOf(withNora, {
        readingOf: (seat) => (seat.folder === "areas/finance" ? { value: "$640", date: "2026-11-23", series: [480, 640] } : undefined),
      });
      const finance = one("area-box-areas/finance");
      expect(strip(finance.textContent)).toContain("$640");
      expect(strip(one("area-metric", finance).textContent)).not.toContain("Needs a look");
      expect(all("area-verdict-over", finance)).toHaveLength(0);
      expect(one("area-metric", finance).getAttribute("title")).toContain("Needs a look");
      expect(one("area-metric", finance).getAttribute("aria-label")).toContain("Needs a look");
    });

    test("no reading yet sits in the value's place, with the goal", async () => {
      await chartOf(withNora);
      const finance = one("area-box-areas/finance");
      expect(strip(one("area-metric-value", finance).textContent)).toBe("No readings yet");
      expect(strip(finance.textContent)).toContain("under $600");
    });

    test("a sub-area with sub-areas of its own folds them, and what is unfolded is kept", async () => {
      const remember = { workspaceId: "ws_test", folder: ROOT };
      await chartOf(withNora, { remember });
      await press(one("area-fold-areas/finance"));
      expect(all("area-box-areas/finance/payroll/taxes")).toHaveLength(0);
      // "1 sub-area", never "inside" or a count of what needs a look (the owner, 2026-11-26).
      expect(strip(one("area-fold-areas/finance/payroll").textContent)).toBe("1 sub-area");
      expect(strip(one("area-fold-areas/finance").textContent)).toBe("1 sub-area");
      expect(strip(document.body.textContent).toLowerCase()).not.toContain("a look");
      await press(one("area-fold-areas/finance/payroll"));
      expect(all("area-box-areas/finance/payroll/taxes")).toHaveLength(1);
      await chartOf(withNora, { remember });
      expect(all("area-box-areas/finance/payroll/taxes")).toHaveLength(1);
      // A sub-area with none of its own has no fold.
      expect(all("area-fold-areas/finance/payroll/taxes")).toHaveLength(0);
    });

    test("the time a metric covers follows its name, unless the name already says it", () => {
      expect(periodBeside({ label: "New actives", period: "this week" })).toBe("this week");
      expect(periodBeside({ label: "Net burn", period: "MTD" })).toBe("MTD");
      expect(periodBeside({ label: "Weekly deploys", period: "this week" })).toBe("");
      expect(periodBeside({ label: "Deploys per week", period: "7d" })).toBe("");
      expect(periodBeside({ label: "Returning users", period: "" })).toBe("");
    });
  });

  test("the top row's chevron folds everything under it", async () => {
    await render();
    await press(one("area-toggle-areas"));
    expect(all("area-row-areas/finance")).toHaveLength(0);
    expect(all("area-row-areas/design")).toHaveLength(0);
  });

  test("on a phone, the open folder is a heading that opens its seat menu, and each area keeps its metric under its name", async () => {
    const menus: string[] = [];
    await render({ compact: true, onMenu: (seat) => menus.push(seat.folder) });
    const head = one("area-row-root");
    expect(strip(head.textContent)).toContain("Supa");
    await press(head);
    expect(menus).toEqual([ROOT]);
    expect(strip(one("area-row-areas/finance").textContent)).toContain("Monthly cost");
    expect(all("area-notes-areas/finance")).toHaveLength(0);
  });
});
