/**
 * @jest-environment jsdom
 */

/**
 * The Projects List (`folderPage/projects/RankedList.tsx`), grouped by
 * priority P0 to P4 (Dev, 2026-12-08, replacing the rank): its groups and rows, what a drop on a group or row means (`dropPlans.ts`), and
 * the health word, owner and "N days ago" a row ends with.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { RowExtrasProvider, rowExtras } from "../features/console/files/folderPage/rowExtras";
import { folderItems, type FolderItem } from "../features/console/files/folderPage/model";
import { DROP_FINISHED_NOTE, DROP_HEADER_NOTE, planGroupDrop } from "../features/console/files/folderPage/projects/dropPlans";
import { RankedList, densityOf } from "../features/console/files/folderPage/projects/RankedList";
import { projectsLook, setProjectsRedesign } from "../features/console/files/folderPage/projectsLook";
import type { ListNote } from "../features/console/files/listBlock/model";
import type { FileEntry } from "../features/console/files/types";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 11, 5, 12).getTime();
const FOLDER = "projects/shop";

const note = (name: string, properties: ListNote["properties"], updatedAt: number | null, heading: string): ListNote => ({
  path: `${FOLDER}/${name}`,
  properties,
  updatedAt: updatedAt ?? undefined,
  heading,
});

/** P0 to P2, two with no priority with dates, one with no owner or status. */
const NOTES: ListNote[] = [
  note("alpha.md", { status: "in progress", priority: "p0", owner: "@ada", percent: "80" }, NOW - DAY, "Alpha"),
  note("bravo.md", { status: "to do", priority: "p1", owner: "@bo", risk: "Supplier is late" }, NOW - 2 * DAY, "Bravo"),
  note("charlie.md", { status: "Stalled", priority: "p2" }, NOW - DAY, "Charlie"),
  note("delta.md", { status: "to do" }, NOW - 20 * DAY, "Delta"),
  note("echo.md", { status: "in progress", owner: "Lint Bot" }, NOW - 3 * DAY, "Echo"),
  note("foxtrot.md", {}, null, ""),
];

const ENTRIES: FileEntry[] = NOTES.map((each) => ({
  kind: "file",
  path: each.path,
  name: each.path.split("/").pop()!,
  visibility: "team",
  inherited: "team",
  exception: false,
  readOnly: false,
}));

const ITEMS: FolderItem[] = folderItems(FOLDER, ENTRIES, NOTES).items;
const byName = (name: string) => ITEMS.find((item) => item.path === `${FOLDER}/${name}`)!;

const roots: (() => void)[] = [];
afterEach(() => {
  while (roots.length > 0) roots.pop()!();
  document.body.innerHTML = "";
  setProjectsRedesign(null as unknown as boolean);
  projectsLook.redesign = false;
});

beforeEach(() => windowOf(1280));

function windowOf(width: number) {
  Object.defineProperty(document.documentElement, "clientWidth", { value: width, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: 800, configurable: true });
  window.dispatchEvent(new Event("resize"));
}

async function mount(node: (items: FolderItem[]) => ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
  roots.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  const extras = rowExtras(ITEMS, () => "not-started", () => ({ kind: "nobody" }));
  await act(async () => {
    root.render(createElement(SafeAreaProvider, { initialMetrics: { frame: { x: 0, y: 0, width: 1280, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } }, children: createElement(RowExtrasProvider, { extras, children: node(ITEMS) }) }));
  });
  await act(async () => {});
  return container;
}

const testIds = (container: HTMLElement, testID: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${testID}"]`)];

describe("planGroupDrop, by priority", () => {
  const isDone = (status: string) => status.toLowerCase() === "finished";
  const drop = (dragged: string, group: string, onHeader = false) =>
    planGroupDrop({ by: "priority", items: ITEMS, dragged: `${FOLDER}/${dragged}`, group, onHeader, write: null }, isDone);

  // Sabotage: refuse a drop on a row of another group (the old status rule) and this fails.
  test("a project dropped anywhere in another priority's group, its head or a row, takes that priority", () => {
    expect(drop("charlie.md", "p0")).toEqual({ kind: "field", key: "priority", value: "p0", item: byName("charlie.md") });
    expect(drop("delta.md", "p3", true)).toEqual({ kind: "field", key: "priority", value: "p3", item: byName("delta.md") });
  });

  test("a project dropped on No priority loses its priority", () => {
    expect(drop("bravo.md", "none", true)).toEqual({ kind: "field", key: "priority", value: null, item: byName("bravo.md") });
  });

  test("a drop in its own group does nothing: there is no order inside a priority", () => {
    expect(drop("alpha.md", "p0")).toEqual({ kind: "none" });
    expect(drop("delta.md", "none", true)).toEqual({ kind: "none" });
  });

  test("a drop on Finished is refused: a project is finished by its status", () => {
    expect(drop("alpha.md", "finished", true)).toEqual({ kind: "refuse", note: DROP_FINISHED_NOTE });
  });
});

describe("planGroupDrop, by status", () => {
  const status = (dragged: string, group: string, onHeader: boolean, groupEmpty = false, write: string | null = group) =>
    planGroupDrop({
      by: "status",
      items: ITEMS,
      dragged: `${FOLDER}/${dragged}`,
      group,
      onHeader,
      groupEmpty,
      write,
    });

  test("a row of another non-empty status is refused, with the note saying to use the header", () => {
    expect(status("alpha.md", "to do", false)).toEqual({ kind: "refuse", note: DROP_HEADER_NOTE });
  });

  test("the header of another status writes that status", () => {
    expect(status("alpha.md", "to do", true)).toEqual({ kind: "field", key: "status", value: "to do", item: byName("alpha.md") });
  });

  test("an empty group takes the card as a field change", () => {
    expect(status("alpha.md", "finished", false, true)).toEqual({ kind: "field", key: "status", value: "finished", item: byName("alpha.md") });
  });

  test("a drop inside its own group changes nothing", () => {
    expect(status("charlie.md", "Stalled", false)).toEqual({ kind: "none" });
  });
});

describe("the list by priority", () => {
  // Sabotage: drop the empty priorities' heads and P3 and P4 go missing here.
  test("P0 to P4 in order, an empty one still a head to drop on, then No priority newest first, with the counts", async () => {
    setProjectsRedesign(true);
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    const heads = testIds(container, "projects-group-head");
    expect(heads.map((head) => head.textContent)).toEqual(["P0 · 1", "P1 · 1", "P2 · 1", "P3 · 0", "P4 · 0", "No priority · 3"]);
    // An empty priority's head is its drop place: no dashed box under it.
    expect(testIds(container, "projects-empty-group")).toHaveLength(0);
    const names = testIds(container, "folder-row").map((row) => row.textContent?.replace(/\u2066|\u2069/g, ""));
    expect(names.map((text) => text?.match(/alpha|bravo|charlie|echo|delta|foxtrot/i)?.[0])).toEqual(["Alpha", "Bravo", "Charlie", "Echo", "Delta", "Foxtrot"]);
  });

  // The approved mock (Dev2, 2026-12-06): a row is the project's short name, never its long heading.
  // Sabotage: FolderRow ignoring `title` draws "alpha.md", and this fails.
  test("a row is called by its short name: its file or folder name in words, first letter up", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    const text = testIds(container, "folder-row").map((row) => row.textContent?.replace(/\u2066|\u2069/g, "") ?? "");
    expect(text.some((each) => each.includes("Alpha"))).toBe(true);
    expect(text.some((each) => each.includes("alpha.md"))).toBe(false);
    expect(text.some((each) => each.includes("Foxtrot"))).toBe(true);
  });

  // Sabotage: hide the ok pill again and the first "On track" goes missing.
  test("every row has its health pill, On track included, and Updated says today or Nd", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(testIds(container, "projects-health").map((pill) => pill.textContent)).toEqual(["On track", "At risk", "Stalled", "No update 3d", "No update 20d", "No status"]);
    expect(testIds(container, "projects-updated").map((node) => node.textContent)).toEqual(["1d", "2d", "1d", "3d", "20d"]);
    expect(testIds(container, "projects-priority").map((node) => node.textContent)).toEqual(["P0", "P1", "P2", "–", "–", "–"]);
  });

  test("the count chips say how many are active, in progress, to do, need attention and have no priority, and each one filters", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    const chips = testIds(container, "projects-counts")[0]!;
    expect(chips.textContent).toBe("6 active2 in progress2 to do5 need attention3 no priority");
    await act(async () => {
      testIds(container, "projects-count-attention")[0]!.click();
    });
    const names = testIds(container, "folder-row").map((row) => row.textContent?.match(/alpha|bravo|charlie|echo|delta|foxtrot/i)?.[0]);
    expect(names).toEqual(["Bravo", "Charlie", "Echo", "Delta", "Foxtrot"]);
  });

  test("a project's percent is a bar and its number; one with none is a dash", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(testIds(container, "projects-meter")).toHaveLength(1);
    expect(testIds(container, "projects-percent").map((cell) => cell.textContent)).toEqual(["80%", "—", "—", "—", "—", "—"]);
  });

  test("under 880 wide a row is the mock's one line: the face, a short bar and its percent, and the status word for a row that needs a look (no dot: the owner, 2026-12-08)", async () => {
    windowOf(800);
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 800 }));
    expect(container.textContent).not.toContain("@ada");
    expect(container.textContent).toContain("80%");
    expect(testIds(container, "projects-meter").length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain("On track");
    expect(container.textContent).toContain("At risk");
  });

  test("on a phone the ring's slot stays empty and the health word takes the second line, so the name has the room (Mock Verifier, 2026-12-07)", async () => {
    // Sabotage: drop FolderRow's `glyph` and the rings come back here, and this fails.
    projectsLook.redesign = true;
    windowOf(390);
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 390 }));
    expect(container.querySelector('[data-testid^="status-ring-"]')).toBeNull();
    expect(container.querySelector('[data-testid^="status-mark-"]')).toBeNull();
    const trails = testIds(container, "projects-trail");
    expect(trails.some((trail) => trail.querySelector('[data-testid="projects-health"]') !== null)).toBe(false);
    expect(testIds(container, "projects-health").length).toBeGreaterThan(0);
  });

  // Dev2, 2026-12-07: with the panel open in a laptop window the List kept the full table in ~550, the names were
  // squeezed to nothing and "12 PRs" ran past the panel's rule. It now draws by its own width.
  test("the List picks its row by its own width: the full table, a mid row beside a panel, the phone's row", () => {
    // Sabotage: go back to the page's width and a 550 List beside the panel is "wide" again.
    expect(densityOf(980)).toBe("wide");
    expect(densityOf(820)).toBe("wide");
    // The page's own column at 1440 with no panel open is about 800: it must stay the mock's full table (#431 drew it mid).
    expect(densityOf(800)).toBe("wide");
    expect(densityOf(760)).toBe("wide");
    expect(densityOf(550)).toBe("mid");
    expect(densityOf(519)).toBe("narrow");
    expect(densityOf(358)).toBe("narrow");
  });

  test("beside a panel (mid) a row keeps its name, Updated and its PR count, and drops the owner's name and the On track word", async () => {
    windowOf(600);
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 600 }));
    expect(container.textContent).not.toContain("@ada");
    expect(container.textContent).not.toContain("On track");
    expect(testIds(container, "projects-updated").length).toBeGreaterThan(0);
    expect(container.textContent).toContain("At risk");
  });

  test("wide, the owner and the percent are drawn", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(container.textContent).toContain("@ada");
    expect(container.textContent).toContain("80%");
  });

  test("each project leads with its ring: filled to its percent, the pause mark when stalled, dotted when it has no status", async () => {
    projectsLook.redesign = true;
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(testIds(container, "status-ring-80")).toHaveLength(1);
    expect(testIds(container, "status-mark-stalled")).toHaveLength(1);
    expect(testIds(container, "status-mark-unset")).toHaveLength(1);
    expect(container.querySelector('[data-testid="folder-row-status-words"]')).toBeNull();
    expect(container.querySelector('[aria-label="in progress, 80%"]')).not.toBeNull();
  });

  test("outside the Projects page a row keeps the plain status dot", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(container.querySelector('[data-testid^="status-ring-"]')).toBeNull();
    expect(container.querySelector('[data-testid="folder-row-status-words"]')).not.toBeNull();
  });

  test("a filter that matches nothing says so", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: ["@nobody"], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: false, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(testIds(container, "folder-row")).toHaveLength(0);
    expect(testIds(container, "projects-empty")).toHaveLength(1);
  });
});

// Dev, 2026-12-08: "remove the proposal thing". Sabotage: draw any line under a row again and this fails.
describe("no proposal lines", () => {
  test("a row is its one line: nothing proposed, approved or undone under it", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "priority", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, rows: ENTRIES, owners: undefined, canWrite: true, write: () => undefined, onOpen: () => undefined, pageWidth: 1280 }));
    expect(container.textContent).not.toMatch(/proposes|Approve|Decline|changed rank/);
    for (const row of testIds(container, "projects-row")) expect(row.children).toHaveLength(1);
  });
});
