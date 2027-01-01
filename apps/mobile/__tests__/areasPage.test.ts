/**
 * @jest-environment jsdom
 */

/**
 * THE AREAS FOLDER IS A LIST AND A CHART OF WHO HOLDS WHAT.
 *
 * The owner, 2026-11-23, after several prototype rounds: the Areas folder's
 * page offers List (the default, as for projects) and Chart; each row or box
 * is a seat, a right-click or ⋯ opens its menu, and Edit seat writes the
 * area's `about.md` and the holder's how-to-reach card in `people/`, which
 * everyone in the workspace sees. See
 * `docs/decisions/app-and-console/areas-as-seats.md`.
 *
 * The properties with teeth: the switch is List · Chart, never Board; a
 * folder outside the Areas folder shows no such switch; the cards' folder is
 * never drawn as an area; a seat saved writes its lines to its own about.md
 * and the card to people/, and a member is offered no Save.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The Areas page's Connect a source asks the url sources' syncs with the console grant; no gateway here.
// The page reads the workspace's saved webhooks (`botHookList`); none here.
jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
// The app's note read (`useReadNote`) goes to the gateway: here it is answered by this test's own `useAction`, under the
// name `files.readNote`.
jest.mock("../features/console/files/useReadNote", () => ({
  useReadNote: () =>
    (jest.requireMock("convex/react") as { useAction: (ref: unknown) => unknown }).useAction(
      (require("@context/convex/_generated/api") as { api: { functions: { files: { readNote: unknown } } } }).api.functions.files.readNote,
    ),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No fixture gateway session");
  },
}));

import type { ListNote } from "../features/console/files/listBlock/model";
import type { FolderListing } from "../features/console/files/types";
import { forgetViews } from "../features/console/files/folderPage/viewMemory";
import { all, entry, host, mount, one, press, strip, type, unmountAll, windowOf, type Write } from "./projectPage/fixtures";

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

const LISTING: FolderListing = {
  path: "areas",
  folderDefault: "team",
  entries: [entry("folder", "areas/finance"), entry("folder", "areas/engineering"), entry("folder", "areas/design"), entry("folder", "areas/people")],
  truncated: false,
  manifestUsable: true,
};

beforeEach(() => {
  windowOf(1280);
  forgetViews();
  try {
    localStorage.clear();
  } catch {
    // no storage here
  }
});
afterEach(unmountAll);

const view = (name: string) => one(`folder-view-${name}`);

describe("the Areas folder", () => {
  test("opens in List under a List · Chart switch, with every area and no people card as an area", async () => {
    await mount(host([], { notes: AREAS }), LISTING);
    expect(all("folder-view-switch")).toHaveLength(1);
    expect(all("folder-view-board")).toHaveLength(0);
    expect(view("list").getAttribute("aria-selected")).toBe("true");
    expect(all("areas-list")).toHaveLength(1);
    const rows = all("area-row-areas/finance").concat(all("area-row-areas/engineering"), all("area-row-areas/design"));
    expect(rows).toHaveLength(3);
    expect(all("area-row-areas/people")).toHaveLength(0);
    // A sub-area that declares a seat is an area, folded under its parent on open; a note is a file row.
    expect(all("area-row-areas/finance/payroll")).toHaveLength(0);
    await press(one("area-toggle-areas/finance"));
    expect(all("area-row-areas/finance/payroll")).toHaveLength(1);
    // Notes and folders left the rows for the side panel (the owner, 2026-11-26).
    expect(all("area-notes-areas/finance")).toHaveLength(0);
    expect(all("area-file-areas/finance/budget.md")).toHaveLength(0);
  });

  test("Chart draws the open folder's areas as boxes", async () => {
    await mount(host([], { notes: AREAS }), LISTING);
    await press(view("chart"));
    expect(all("areas-chart")).toHaveLength(1);
    expect(all("area-box-areas/finance")).toHaveLength(1);
    expect(all("area-box-areas/people")).toHaveLength(0);
    expect(strip(one("area-box-areas/engineering").textContent)).not.toContain("No manager loop");
  });

  test("Chart is an org chart: the workspace on top, lines down to each area, sub-areas under their parent", async () => {
    await mount(host([], { notes: AREAS }), LISTING);
    await press(view("chart"));
    const top = one("area-box-areas");
    expect(strip(top.textContent)).toContain("3 areas");
    // No "needs a look" count: the colours say it (the owner, 2026-11-26).
    expect(strip(top.textContent)).not.toContain("a look");
    expect(all("area-line").length).toBeGreaterThan(2);
    // Payroll is folded under Finance's box until its "1 sub-area" line is pressed, then drawn in Finance's column.
    expect(all("area-box-areas/finance/payroll")).toHaveLength(0);
    expect(strip(one("area-fold-areas/finance").textContent)).toBe("1 sub-area");
    await press(one("area-fold-areas/finance"));
    expect(all("area-box-areas/finance/payroll")).toHaveLength(1);
    // How it is run and what files it holds are in the side panel, not on the box (the owner, 2026-11-26).
    expect(strip(one("area-box-areas/engineering").textContent)).not.toContain("1 note");
  });

  test("an empty seat is a dashed box that offers Assign owner, which opens the seat", async () => {
    await mount(host([], { notes: AREAS }), LISTING);
    await press(view("chart"));
    expect(one("area-box-areas/design").querySelector('[aria-label="Design, no owner"]')).not.toBeNull();
    await press(one("area-assign-areas/design"));
    expect(all("seat-dialog")).toHaveLength(1);
  });

  // The owner, 2026-11-23: "in prod this menu doesn't even pop up". A
  // right-click on a row or a box opens that seat's menu, not the page's
  // New note menu behind it: react-native-web forwards no onContextMenu, so
  // the listener goes on the DOM node through useRightClick.
  test.each(["list", "chart"] as const)("a right-click on an area in %s opens its seat menu, not the page's", async (mode) => {
    await mount(host([], { notes: AREAS }), LISTING);
    if (mode === "chart") await press(view("chart"));
    const target = one(mode === "chart" ? "area-box-areas/finance" : "area-row-areas/finance");
    const holder = mode === "chart" ? target : (target.parentElement as HTMLElement);
    await act(async () => {
      holder.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 50 }));
    });
    const items = all("menu-root").flatMap((menu) => Array.from(menu.querySelectorAll<HTMLElement>('[data-testid^="menu-item-"]')).map((node) => strip(node.textContent).trim()));
    expect(items).toContain("Edit seat…");
    expect(items).not.toContain("New note");
  });

  // The owner, 2026-11-23: "why does it flicker from the old ui to the new ui". Until
  // the notes arrive the Areas folder waits, empty, under its List · Chart switch: it
  // never draws the plain listing first.
  test("while its notes load, the Areas folder waits under its switch instead of drawing the plain listing", async () => {
    const page = host([], { notes: AREAS });
    const never = { ...page, source: { ...page.source, load: () => new Promise<never>(() => {}) } };
    await mount(never, LISTING);
    expect(all("areas-waiting")).toHaveLength(1);
    expect(all("folder-view-chart")).toHaveLength(1);
    expect(all("areas-view")).toHaveLength(0);
    expect(document.body.textContent ?? "").not.toContain("engineering");
    // Notes that never come do not leave a blank page: the plain listing takes over.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1600));
    });
    expect(all("areas-waiting")).toHaveLength(0);
    expect(document.body.textContent ?? "").toContain("engineering");
  });

  // The owner, 2026-11-23, holding the prototype's menu beside the shipped one: the seat
  // menu opens with the area and its holder, how to reach them, and an icon on every action.
  test("the seat menu opens with the area, who holds it and how to reach them, then the prototype's actions", async () => {
    await mount(host([], { notes: AREAS }), LISTING);
    await press(document.querySelector<HTMLElement>('[aria-label="Options for engineering"]')!);
    const menu = one("menu-root");
    expect(strip(one("seat-menu-head", menu).textContent)).toContain("Engineering");
    expect(strip(one("seat-menu-holder", menu).textContent)).toContain("Doer");
    const reach = all("seat-menu-reach", menu).map((block) => strip(block.textContent));
    expect(reach.join(" ")).toContain("+1 555 010 0177");
    expect(reach.join(" ")).toContain("Acts for owner · Reach Claude");
    const labels = Array.from(menu.querySelectorAll<HTMLElement>('[data-testid^="menu-item-"]')).map((node) => strip(node.textContent).trim());
    expect(labels).toEqual(expect.arrayContaining(["Edit seat…", "Add a sub-area…", "Change owner…", "Pick a metric…", "Open about.md"]));
    expect(labels.some((label) => label.startsWith("Edit how to reach"))).toBe(true);
  });

  // The prototype's labels: "Open chart" only where the seat has sub-areas to chart.
  test.each<[string, boolean]>([
    ["finance", true],
    ["engineering", false],
  ])("the %s seat menu offers Open chart: %s", async (name, offered) => {
    await mount(host([], { notes: AREAS }), LISTING);
    await press(document.querySelector<HTMLElement>(`[aria-label="Options for ${name}"]`)!);
    const labels = Array.from(one("menu-root").querySelectorAll<HTMLElement>('[data-testid^="menu-item-"]')).map((node) => strip(node.textContent).trim());
    expect(labels.includes("Open chart")).toBe(offered);
    expect(labels).not.toContain("Open");
  });

  // Readings are rows in the area's own metrics.csv (the owner, 2026-11-23): the box and
  // the row show the headline metric's latest value, read at the reader's clearance.
  test.each(["list", "chart"] as const)("the %s shows Finance's latest reading from its metrics.csv", async (mode) => {
    const sheet = "areas/finance/metrics.csv";
    // The page's notes hold no sheet (a folder listing is Markdown only): the sheet is read by name.
    const page = host([], { notes: AREAS });
    const asked: string[] = [];
    const reading = {
      ...page,
      source: {
        ...page.source,
        readBody: async (path: string) => {
          asked.push(path);
          if (path !== sheet) return null;
          return { text: "date:date,metric,value\n2026-11-02,Monthly cost,$540\n2026-11-23,Monthly cost,$512", encrypted: false };
        },
      },
    };
    await mount(reading, LISTING);
    if (mode === "chart") await press(view("chart"));
    await act(async () => {});
    // Every area that names a metric is asked for its sheet; Payroll has none.
    expect(asked.filter((path) => path.endsWith(".csv")).sort()).toEqual([sheet, "areas/finance/payroll/metrics.csv"]);
    const where = one(mode === "chart" ? "area-box-areas/finance" : "area-row-areas/finance");
    expect(strip(where.textContent)).toContain("$512");
    // Against its goal in words, with one verdict, so a number says whether it is good (the owner, 2026-11-24 and 2026-11-26).
    expect(strip(where.textContent)).toContain("under $600");
    // The list row and the chart box both say the verdict in colour, with the words on the hover tip (the owner, 2026-11-26).
    expect(strip(where.textContent)).not.toContain("Exceeds target");
    expect(one("area-metric", where).getAttribute("title")).toContain("Exceeds target");
    // The trend is in the side panel, not on the row or the box.
    expect(all("area-trend", where)).toHaveLength(0);
  });

  // Stage C: an area picks one of the workspace's metrics; with none to pick, the picker says so.
  test("Pick a metric… opens the metric picker, empty in a workspace with no metrics", async () => {
    await mount(host([], { notes: AREAS }), LISTING);
    await press(document.querySelector<HTMLElement>('[aria-label="Options for engineering"]')!);
    await press(one("menu-item-metric"));
    expect(all("seat-dialog")).toHaveLength(0);
    expect(all("metric-picker")).toHaveLength(1);
    expect(strip(one("metric-picker").textContent)).toContain("Engineering metric");
    expect(all("metric-picker-empty")).toHaveLength(1);
  });

  // The owner, 2026-11-24: one metric per area; another metric is a sub-area of its own.
  test("an area with a metric is offered Change metric…, which opens the picker with its target", async () => {
    await mount(host([], { notes: AREAS }), LISTING);
    await press(document.querySelector<HTMLElement>('[aria-label="Options for finance"]')!);
    expect(all("menu-item-metric").map((node) => strip(node.textContent).trim())).toEqual(["Change metric…"]);
    await press(one("menu-item-metric"));
    expect(all("metric-picker")).toHaveLength(1);
  });

  test("its seat still offers no second metric", async () => {
    await mount(host([], { notes: AREAS }), LISTING);
    await press(document.querySelector<HTMLElement>('[aria-label="Options for finance"]')!);
    await press(one("menu-item-edit"));
    expect(document.querySelectorAll('[aria-label="Metric name"]')).toHaveLength(1);
    expect(all("seat-add-metric")).toHaveLength(0);
  });

  test("Edit seat writes the seat to the area's about.md and the card to people/", async () => {
    const writes: Write[] = [];
    await mount(host(writes, { notes: AREAS }), LISTING);
    const options = document.querySelector<HTMLElement>('[aria-label="Options for engineering"]');
    expect(options).not.toBeNull();
    await press(options!);
    const edit = all("menu-root")
      .flatMap((menu) => Array.from(menu.querySelectorAll<HTMLElement>('[data-testid^="menu-item-"]')))
      .find((node) => strip(node.textContent).trim() === "Edit seat…");
    expect(edit).toBeDefined();
    await press(edit!);
    expect(all("seat-dialog")).toHaveLength(1);
    await type(one("seat-phone"), "+1 555 010 0199");
    await press(one("seat-save"));
    await act(async () => {});
    const seatLines = writes.filter(([path]) => path === "areas/engineering/about.md").map(([, key, value]) => [key, value]);
    expect(seatLines).toContainEqual(["owner", "@tess"]);
    expect(seatLines).toContainEqual(["modes", ["Doer"]]);
    const card = writes.filter(([path]) => path === "areas/people/tess.md").map(([, key, value]) => [key, value]);
    expect(card).toContainEqual(["phone", "+1 555 010 0199"]);
    // The card's old "delegates to" line goes: a delegate is per area now (the owner, 2026-11-25).
    expect(card).toContainEqual(["delegation", null]);
    expect(seatLines).toContainEqual(["delegate", "Claude"]);
    // Credentials never land in a card.
    expect(card.map(([key]) => key).some((key) => /password|secret|token|login/i.test(String(key)))).toBe(false);
  });

  test("the owner is a person from the workspace, optionally with their agent, or an agent alone", async () => {
    const writes: Write[] = [];
    // An owner word found in some note is not offered: only the workspace's people and its agents are.
    const notes = [
      ...AREAS.map((note) => (note.path === "areas/about.md" ? { ...note, properties: { agents: "Claude, Codex" } } : note)),
      { path: "areas/finance/costs.md", properties: { owner: "Finance coworker (Grok Bot) for Nora" } },
    ];
    await mount(host(writes, { notes }), LISTING);
    await press(document.querySelector<HTMLElement>('[aria-label="Options for finance"]')!);
    const edit = all("menu-root")
      .flatMap((menu) => Array.from(menu.querySelectorAll<HTMLElement>('[data-testid^="menu-item-"]')))
      .find((node) => strip(node.textContent).trim() === "Edit seat…");
    await press(edit!);
    await act(async () => {});
    expect(one("seat-owner-person").getAttribute("aria-checked")).toBe("true");
    const people = all("seat-person").map((node) => strip(node.textContent).trim());
    expect(people).toEqual(["Tess · @tess", "Nora · @nora"]);
    expect(strip(one("seat-dialog").textContent)).not.toContain("Grok Bot");

    const tess = all("seat-person").find((node) => strip(node.textContent).includes("@tess"))!;
    await press(tess);
    const claude = all("seat-delegate-input-chip").find((node) => strip(node.textContent).trim() === "Claude");
    expect(claude).toBeDefined();
    await press(claude!);
    await press(one("seat-save"));
    await act(async () => {});
    const lines = writes.filter(([path]) => path === "areas/finance/about.md").map(([, key, value]) => [key, value]);
    expect(lines).toContainEqual(["owner", "@tess"]);
    expect(lines).toContainEqual(["delegate", "Claude"]);
    expect(lines).toContainEqual(["helper", null]);
  });

  test("an agent can hold a seat alone, picked from the workspace's agents", async () => {
    const writes: Write[] = [];
    const notes = AREAS.map((note) => (note.path === "areas/about.md" ? { ...note, properties: { agents: "Claude, Codex" } } : note));
    await mount(host(writes, { notes }), LISTING);
    await press(document.querySelector<HTMLElement>('[aria-label="Options for engineering"]')!);
    const edit = all("menu-root")
      .flatMap((menu) => Array.from(menu.querySelectorAll<HTMLElement>('[data-testid^="menu-item-"]')))
      .find((node) => strip(node.textContent).trim() === "Edit seat…");
    await press(edit!);
    await press(one("seat-owner-agent"));
    expect(all("seat-person")).toHaveLength(0);
    const agents = all("seat-agent-input-chip").map((node) => strip(node.textContent).trim());
    expect(agents).toEqual(["Claude", "Codex"]);
    await press(all("seat-agent-input-chip")[1]!);
    await press(one("seat-save"));
    await act(async () => {});
    const lines = writes.filter(([path]) => path === "areas/engineering/about.md").map(([, key, value]) => [key, value]);
    expect(lines).toContainEqual(["owner", "Codex"]);
    // An agent owner has no delegate: engineering's is cleared.
    expect(lines.some(([key, value]) => (key === "delegate" || key === "helper") && value !== null)).toBe(false);
  });

  test("saving a seat without touching a card writes no card", async () => {
    const writes: Write[] = [];
    await mount(host(writes, { notes: AREAS }), LISTING);
    await press(document.querySelector<HTMLElement>('[aria-label="Options for finance"]')!);
    const edit = all("menu-root")
      .flatMap((menu) => Array.from(menu.querySelectorAll<HTMLElement>('[data-testid^="menu-item-"]')))
      .find((node) => strip(node.textContent).trim() === "Edit seat…");
    await press(edit!);
    await press(one("seat-save"));
    await act(async () => {});
    expect(writes.some(([path]) => path === "areas/finance/about.md")).toBe(true);
    expect(writes.some(([path]) => path.startsWith("areas/people/"))).toBe(false);
  });

  test("a member sees the seat but is offered no Save", async () => {
    await mount(host(null, { notes: AREAS }), LISTING);
    await press(document.querySelector<HTMLElement>('[aria-label="Options for finance"]')!);
    const edit = all("menu-root")
      .flatMap((menu) => Array.from(menu.querySelectorAll<HTMLElement>('[data-testid^="menu-item-"]')))
      .find((node) => strip(node.textContent).trim() === "View seat…");
    expect(edit).toBeDefined();
    await press(edit!);
    expect(all("seat-dialog")).toHaveLength(1);
    expect(all("seat-save")).toHaveLength(0);
  });

  test("a personal workspace's Areas folder is the plain listing: no seats, no List · Chart switch", async () => {
    await mount({ ...host([], { notes: AREAS }), personal: true }, LISTING);
    expect(all("folder-view-chart")).toHaveLength(0);
    expect(all("areas-view")).toHaveLength(0);
    expect(all("areas-list")).toHaveLength(0);
    expect(all("areas-waiting")).toHaveLength(0);
  });

  test("a folder outside the Areas folder has no List · Chart switch", async () => {
    await mount(host([], { notes: [{ path: "resources/a.md", properties: {} }] }), {
      path: "resources",
      folderDefault: "team",
      entries: [entry("file", "resources/a.md")],
      truncated: false,
      manifestUsable: true,
    });
    expect(all("folder-view-chart")).toHaveLength(0);
    expect(all("areas-view")).toHaveLength(0);
  });
});
