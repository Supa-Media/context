/**
 * @jest-environment jsdom
 */

/**
 * The Projects List, ranked (`folderPage/projects/RankedList.tsx`): its
 * groups and rows, what a drop on a group or row means (`dropPlans.ts`), and
 * the health word, owner and "N days ago" a row ends with.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { RowExtrasProvider, rowExtras } from "../features/console/files/folderPage/rowExtras";
import { folderItems, type FolderItem } from "../features/console/files/folderPage/model";
import { DROP_HEADER_NOTE } from "../features/console/files/folderPage/projects/rankMoves";
import { planGroupDrop } from "../features/console/files/folderPage/projects/dropPlans";
import { RankedList, densityOf } from "../features/console/files/folderPage/projects/RankedList";
import { clearBots, setBots } from "../features/console/faces/botIdentity";
import type { Planned } from "../features/console/files/folderPage/tasks/taskWrites";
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

/** Ranked 1 to 3, two unranked with dates, one with no owner or status. */
const NOTES: ListNote[] = [
  note("alpha.md", { status: "in progress", priority: "1", owner: "@ada", percent: "80" }, NOW - DAY, "Alpha"),
  note("bravo.md", { status: "to do", priority: "2", owner: "@bo", risk: "Supplier is late" }, NOW - 2 * DAY, "Bravo"),
  note("charlie.md", { status: "Stalled", priority: "3" }, NOW - DAY, "Charlie"),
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

const STAMP = { by: "@ada", now: NOW };

describe("planGroupDrop, by rank", () => {
  const rank = (dragged: string, group: string, before: string | null, onHeader = false, groupEmpty = false) =>
    planGroupDrop({ by: "rank", items: ITEMS, dragged: `${FOLDER}/${dragged}`, group, before: before === null ? null : `${FOLDER}/${before}`, onHeader, groupEmpty, write: null, stamp: STAMP });

  test("a ranked project dropped above another re-ranks, and the ranks come out 1..N", () => {
    const plan = rank("charlie.md", "ranked", "alpha.md");
    expect(plan.kind).toBe("write");
    if (plan.kind !== "write") return;
    expect(plan.planned.length).toBe(3);
    expect(plan.message(plan.planned.length)).toContain("Wrote priority: 1 to projects/shop/charlie.md");
  });

  test("an unranked project dropped on the Ranked header goes last in the ranks", () => {
    const plan = rank("delta.md", "ranked", null, true);
    expect(plan.kind).toBe("write");
    if (plan.kind !== "write") return;
    expect(plan.message(1)).toContain("Wrote priority: 4 to projects/shop/delta.md");
  });

  test("a ranked project dropped on Needs a rank loses its rank", () => {
    const plan = rank("bravo.md", "unranked", null, true);
    expect(plan.kind).toBe("write");
    if (plan.kind !== "write") return;
    expect(plan.message(1)).toContain("Wrote priority: none to projects/shop/bravo.md");
  });

  test("an unranked project dropped on Needs a rank does nothing", () => {
    expect(rank("delta.md", "unranked", null, true)).toEqual({ kind: "none" });
  });
});

describe("planGroupDrop, by status", () => {
  const status = (dragged: string, group: string, before: string | null, onHeader: boolean, groupEmpty = false, write: string | null = group) =>
    planGroupDrop({
      by: "status",
      items: ITEMS,
      dragged: `${FOLDER}/${dragged}`,
      group,
      before: before === null ? null : `${FOLDER}/${before}`,
      onHeader,
      groupEmpty,
      write,
      stamp: STAMP,
    });

  test("a row of another non-empty status is refused, with the note saying to use the header", () => {
    expect(status("alpha.md", "to do", `${FOLDER}/delta.md`.slice(FOLDER.length + 1), false)).toEqual({ kind: "refuse", note: DROP_HEADER_NOTE });
  });

  test("the header of another status writes that status", () => {
    expect(status("alpha.md", "to do", null, true)).toEqual({ kind: "field", key: "status", value: "to do", item: byName("alpha.md") });
  });

  test("an empty group takes the card as a field change", () => {
    expect(status("alpha.md", "finished", null, false, true)).toEqual({ kind: "field", key: "status", value: "finished", item: byName("alpha.md") });
  });

  test("a drop inside its own group re-ranks it", () => {
    const plan = status("charlie.md", "Stalled", "alpha.md", false);
    expect(plan.kind).toBe("write");
  });
});

describe("the ranked list", () => {
  test("two groups, Ranked by rank then Needs a rank newest first, with the counts", async () => {
    setProjectsRedesign(true);
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    const heads = testIds(container, "projects-group-head");
    expect(heads.map((head) => head.textContent)).toEqual(["Ranked · 3", "Needs a rank · 3"]);
    const names = testIds(container, "folder-row").map((row) => row.textContent?.replace(/\u2066|\u2069/g, ""));
    expect(names.map((text) => text?.match(/alpha|bravo|charlie|echo|delta|foxtrot/i)?.[0])).toEqual(["Alpha", "Bravo", "Charlie", "Echo", "Delta", "Foxtrot"]);
  });

  // The approved mock (Dev2, 2026-12-06): a row is the project's short name, never its long heading.
  // Sabotage: FolderRow ignoring `title` draws "alpha.md", and this fails.
  test("a row is called by its short name: its file or folder name in words, first letter up", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    const text = testIds(container, "folder-row").map((row) => row.textContent?.replace(/\u2066|\u2069/g, "") ?? "");
    expect(text.some((each) => each.includes("Alpha"))).toBe(true);
    expect(text.some((each) => each.includes("alpha.md"))).toBe(false);
    expect(text.some((each) => each.includes("Foxtrot"))).toBe(true);
  });

  // Sabotage: hide the ok pill again and the first "On track" goes missing.
  test("every row has its health pill, On track included, and Updated says today or Nd", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(testIds(container, "projects-health").map((pill) => pill.textContent)).toEqual(["On track", "At risk", "Stalled", "No update 3d", "No update 20d", "On track"]);
    expect(testIds(container, "projects-updated").map((node) => node.textContent)).toEqual(["1d", "2d", "1d", "3d", "20d"]);
    expect(testIds(container, "projects-rank").map((node) => node.textContent)).toEqual(["#1", "#2", "#3", "–", "–", "–"]);
  });

  test("the count chips say how many are active, in progress, to do, need attention and not ranked, and each one filters", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    const chips = testIds(container, "projects-counts")[0]!;
    expect(chips.textContent).toBe("6 active2 in progress2 to do4 need attention3 not ranked");
    await act(async () => {
      testIds(container, "projects-count-attention")[0]!.click();
    });
    const names = testIds(container, "folder-row").map((row) => row.textContent?.match(/alpha|bravo|charlie|echo|delta|foxtrot/i)?.[0]);
    expect(names).toEqual(["Bravo", "Charlie", "Echo", "Delta"]);
  });

  test("a project's percent is a bar and its number; one with none is a dash", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(testIds(container, "projects-meter")).toHaveLength(1);
    expect(testIds(container, "projects-percent").map((cell) => cell.textContent)).toEqual(["80%", "—", "—", "—", "—", "—"]);
  });

  test("under 880 wide a row is the mock's one line: the face, a short bar and its percent, and a dot for a row that needs a look", async () => {
    windowOf(800);
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 800 }));
    expect(container.textContent).not.toContain("@ada");
    expect(container.textContent).toContain("80%");
    expect(testIds(container, "projects-meter").length).toBeGreaterThan(0);
    expect(container.textContent).not.toContain("On track");
    expect(container.querySelector('[aria-label="At risk"]')).not.toBeNull();
  });

  test("on a phone the ring gives its slot to the health dot, so the name has the room (Mock Verifier, 2026-12-07)", async () => {
    // Sabotage: drop FolderRow's `glyph` and the rings come back here, and this fails.
    projectsLook.redesign = true;
    windowOf(390);
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 390 }));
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
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 600 }));
    expect(container.textContent).not.toContain("@ada");
    expect(container.textContent).not.toContain("On track");
    expect(testIds(container, "projects-updated").length).toBeGreaterThan(0);
    expect(container.querySelector('[aria-label="At risk"]')).not.toBeNull();
  });

  test("wide, the owner and the percent are drawn", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(container.textContent).toContain("@ada");
    expect(container.textContent).toContain("80%");
  });

  test("each project leads with its ring: filled to its percent, the pause mark when stalled, dotted when it has no status", async () => {
    projectsLook.redesign = true;
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(testIds(container, "status-ring-80")).toHaveLength(1);
    expect(testIds(container, "status-mark-stalled")).toHaveLength(1);
    expect(testIds(container, "status-mark-unset")).toHaveLength(1);
    expect(container.querySelector('[data-testid^="status-dot-"]')).toBeNull();
    expect(container.querySelector('[aria-label="in progress, 80%"]')).not.toBeNull();
  });

  test("outside the Projects page a row keeps the plain status dot", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: [], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(container.querySelector('[data-testid^="status-ring-"]')).toBeNull();
    expect(container.querySelector('[data-testid^="status-dot-"]')).not.toBeNull();
  });

  test("a filter that matches nothing says so", async () => {
    const container = await mount((items) => createElement(RankedList, { items, by: "rank", filter: { owner: ["@nobody"], status: [], area: [] }, onState: () => undefined, now: NOW, viewer: null, rows: ENTRIES, owners: undefined, canWrite: false, performMany: null, write: null, onOpen: () => undefined, pageWidth: 1280 }));
    expect(testIds(container, "folder-row")).toHaveLength(0);
    expect(testIds(container, "projects-empty")).toHaveLength(1);
  });
});

/** Rank changes made by a bot, a person, and a bot too long ago to still say so (the Undo marker, 2026-12-05). */
describe("the rank marker and its Undo", () => {
  const stamp = (by: string, daysAgo: number, from: string | null = "5") => ({
    "ranked-by": by,
    "ranked-at": new Date(NOW - daysAgo * DAY).toISOString(),
    ...(from === null ? {} : { "ranked-from": from }),
  });
  const MARKED: ListNote[] = [
    note("kiln.md", { status: "to do", priority: "3", ...stamp("Lint Bot", 1) }, NOW - DAY, "Kiln"),
    note("mill.md", { status: "to do", priority: "2", ...stamp("@ada", 1) }, NOW - DAY, "Mill"),
    note("oven.md", { status: "to do", priority: "1", ...stamp("Lint Bot", 8) }, NOW - DAY, "Oven"),
  ];
  const MARK_ITEMS: FolderItem[] = folderItems(FOLDER, MARKED.map((each) => ({ kind: "file" as const, path: each.path, name: each.path.split("/").pop()!, visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false })), MARKED).items;
  const MARK_ROWS: FileEntry[] = MARK_ITEMS.map((item) => ({ kind: "file" as const, path: item.path, name: item.path.split("/").pop()!, visibility: "team" as const, inherited: "team" as const, exception: false, readOnly: false }));

  beforeEach(() => {
    setProjectsRedesign(true);
    setBots([{ name: "Lint Bot", keys: ["Lint Bot"], src: null }]);
  });
  afterEach(() => clearBots());

  const list = (performMany: ((planned: readonly Planned[], message: (count: number) => string) => Promise<string | null>) | null, canWrite = true, pageWidth = 1280) =>
    createElement(RankedList, {
      items: MARK_ITEMS,
      rows: MARK_ROWS,
      by: "rank",
      filter: { owner: [], status: [], area: [] },
      onState: () => undefined,
      now: NOW,
      viewer: "@ada",
      canWrite,
      performMany,
      write: null,
      onOpen: () => undefined,
      pageWidth,
    } as never);

  test("a bot's rank change from the last 7 days says so; a person's, or an older one, says nothing", async () => {
    const container = await mount(() => list(null, false));
    expect(testIds(container, "projects-rank-mark").map((mark) => mark.textContent)).toEqual(["Lint Bot changed rank"]);
    expect(container.textContent).not.toContain("@ada changed rank");
    // Nobody who may not write gets an Undo.
    expect(testIds(container, "projects-undo-rank")).toHaveLength(0);
  });

  test("the Undo writes priority back to ranked-from, and stamps the viewer", async () => {
    const performMany = jest.fn<(planned: readonly Planned[], message: (count: number) => string) => Promise<string | null>>(async () => null);
    const container = await mount(() => list(performMany));
    const undo = testIds(container, "projects-undo-rank");
    expect(undo.map((node) => node.textContent)).toEqual(["Undo"]);
    await act(async () => undo[0]!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(performMany).toHaveBeenCalledTimes(1);
    const [planned, message] = performMany.mock.calls[0]!;
    expect(message(1)).toBe("Wrote priority: 5 to projects/shop/kiln.md");
    const plan = planned[0];
    if (plan?.ok !== true || plan.plan.steps[0]?.kind !== "set") throw new Error("expected a set");
    expect(Object.fromEntries(plan.plan.steps[0].changes)).toMatchObject({ priority: "5", "ranked-by": "@ada", "ranked-from": "3" });
  });

  test("on a phone the marker keeps its words and its Undo, on the line under the name", async () => {
    windowOf(800);
    const performMany = jest.fn<(planned: readonly Planned[], message: (count: number) => string) => Promise<string | null>>(async () => null);
    const container = await mount(() => list(performMany, true, 800));
    expect(testIds(container, "projects-rank-mark")).toHaveLength(1);
    expect(testIds(container, "projects-undo-rank").map((node) => node.textContent)).toEqual(["Undo"]);
  });
});
