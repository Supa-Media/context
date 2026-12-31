/**
 * @jest-environment jsdom
 */

/**
 * The Projects List (`screens/ProjectList.tsx`), grouped by
 * priority P0 to P4 (Dev, 2026-12-08, replacing the rank): its groups and rows, what a drop on a group or row means (`dropPlans.ts`), and
 * the health word, owner and "N days ago" a row ends with.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { RowExtrasProvider, rowExtras } from "../../../features/console/files/folderPage/rowExtras";
import { folderItems, type FolderItem } from "../../../features/console/files/folderPage/model";
import { DROP_FINISHED_NOTE, DROP_HEADER_NOTE, planGroupDrop } from "@context/projects/screens/logic/dropPlans";
import { COLUMNS, MID_HEALTH_MAX, MID_NAME_MIN, STATUS_MAX, densityOf, sortedItems } from "@context/projects/screens/logic/projectList";
import { RankedList } from "@context/projects/screens/old/RankedList";
import { ProjectList } from "@context/projects/screens/ProjectList";
import { healthWordsOf } from "@context/projects/screens/logic/healthWords";
import { parseLifecycle } from "@context/projects/screens/logic/lifecycle";
import { projectsLook, setProjectsRedesign } from "../../../features/console/files/folderPage/projectsLook";
import type { FolderListSource, ListNote } from "../../../features/console/files/listBlock/model";
import type { FileEntry } from "../../../features/console/files/types";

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
  note("alpha.md", { status: "in progress", priority: "p0", owner: "@ada", assignee: "@cy", percent: "80" }, NOW - DAY, "Alpha"),
  note("bravo.md", { status: "to do", priority: "p1", owner: "@bo", risk: "Supplier is late" }, NOW - 2 * DAY, "Bravo"),
  note("charlie.md", { status: "Stalled", priority: "p2" }, NOW - DAY, "Charlie"),
  note("delta.md", { status: "to do", assignee: "unassigned" }, NOW - 20 * DAY, "Delta"),
  note("echo.md", { status: "in progress", owner: "Lint Bot", assignee: "Kiln Bot" }, NOW - 3 * DAY, "Echo"),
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

const HEAD = "id,step,type,owner,approvers,state,by,at,approved,note,due";
/** The steps of a lifecycle.csv with these rows (fake names only). */
const sheet = (...rows: string[]) => parseLifecycle([HEAD, ...rows].join("\n"));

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
  const extras = rowExtras(
    ITEMS,
    () => "not-started",
    () => ({ kind: "nobody" }),
  );
  await act(async () => {
    root.render(
      createElement(SafeAreaProvider, {
        initialMetrics: { frame: { x: 0, y: 0, width: 1280, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } },
        children: createElement(RowExtrasProvider, { extras, children: node(ITEMS) }),
      }),
    );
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

// Both versions until the old one goes (SUPA-542).
const VERSIONS: [string, typeof RankedList][] = [
  ["old", RankedList],
  ["rebuilt", ProjectList],
];

describe.each(VERSIONS)("the list by priority, %s", (_version, List) => {
  // Sabotage: drop the empty priorities' heads and P3 and P4 go missing here.
  test("P0 to P4 in order, an empty one still a head to drop on, then No priority newest first, with the counts", async () => {
    setProjectsRedesign(true);
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 1280,
      }),
    );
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
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 1280,
      }),
    );
    const text = testIds(container, "folder-row").map((row) => row.textContent?.replace(/\u2066|\u2069/g, "") ?? "");
    expect(text.some((each) => each.includes("Alpha"))).toBe(true);
    expect(text.some((each) => each.includes("alpha.md"))).toBe(false);
    expect(text.some((each) => each.includes("Foxtrot"))).toBe(true);
  });

  // Sabotage: hide the ok pill again and the first "On track" goes missing.
  test("every row has its health pill, On track included, and Assignee names who has it, not when it changed", async () => {
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 1280,
      }),
    );
    expect(testIds(container, "projects-health").map((pill) => pill.textContent)).toEqual([
      "On track",
      "At risk: Supplier is late",
      "Blocked: no reason written",
      "No update 3d",
      "No update 20d",
      "No status",
    ]);
    // Dev2, 2026-12-26: Assignee in place of Updated. A project with nobody assigned leaves the cell empty.
    expect(testIds(container, "projects-assignee").map((node) => node.textContent)).toEqual(["@cy", "Kiln Bot"]);
    expect(testIds(container, "projects-columns")[0]!.textContent).toBe("NameHealthOwnerAssigneeLinks");
    expect(container.querySelector('[data-testid="folder-row"]')!.getAttribute("aria-label")).toContain("@ada, assigned to @cy");
    // Grouped by priority the group head says it: no row repeats it (Mock Verifier, 2026-12-10).
    expect(
      testIds(container, "projects-priority")
        .map((node) => node.textContent)
        .filter((text) => text !== ""),
    ).toEqual([]);
  });

  // The approved mock (priority only where it matters): a P3 row draws no "P3" text at all, and its group head still says P3.
  // Sabotage: draw every priority again and "P3" comes back in the row, and this fails.
  test("a P3 row draws no P3 text; its head still names the group", async () => {
    const p3 = folderItems(FOLDER, [ENTRIES[0]!], [note("alpha.md", { status: "to do", priority: "p3" }, NOW - DAY, "Alpha")]).items;
    const container = await mount(() =>
      createElement(List, {
        items: p3,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 1280,
      }),
    );
    expect(testIds(container, "folder-row")).toHaveLength(1);
    expect(testIds(container, "projects-group-head").map((head) => head.textContent)).toContain("P3 · 1");
    // And no empty cell in front of the name: it starts at the table's edge (Dev, 2026-12-24).
    expect(testIds(container, "projects-priority")).toHaveLength(0);
    const rowText = testIds(container, "folder-row")
      .map((row) => row.textContent ?? "")
      .join(" ");
    expect(rowText).not.toContain("P3");
  });

  // Sabotage: put the bar or the percent back into a row and this fails.
  test("no row draws a progress bar or a percent, at any width", async () => {
    for (const width of [1280, 800, 600, 390]) {
      act(() => windowOf(width));
      const container = await mount((items) =>
        createElement(List, {
          items,
          by: "priority",
          filter: { owner: [], status: [], area: [] },
          onState: () => undefined,
          now: NOW,
          rows: ENTRIES,
          owners: undefined,
          canWrite: false,
          write: null,
          onOpen: () => undefined,
          pageWidth: width,
        }),
      );
      expect(testIds(container, "projects-meter")).toHaveLength(0);
      expect(testIds(container, "projects-percent")).toHaveLength(0);
      expect(container.textContent).not.toMatch(/\d+%/);
      expect(container.textContent).not.toContain("Done");
    }
  });

  // Sabotage: give the row back its circle or half-moon and this fails.
  test("no status mark or dot before a name at any width", async () => {
    windowOf(1280);
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 1280,
      }),
    );
    expect(container.querySelector('[data-testid^="status-ring-"]')).toBeNull();
    expect(container.querySelector('[data-testid^="status-mark-"]')).toBeNull();
    expect(container.querySelector('[data-testid^="status-dot-"]')).toBeNull();
  });

  test("the count chips say how many are active, in progress, to do, need attention and have no priority, and each one filters", async () => {
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 1280,
      }),
    );
    const chips = testIds(container, "projects-counts")[0]!;
    expect(chips.textContent).toBe("6 active2 in progress0 verifying2 to do5 need attention3 no priority");
    await act(async () => {
      testIds(container, "projects-count-attention")[0]!.click();
    });
    const names = testIds(container, "folder-row").map((row) => row.textContent?.match(/alpha|bravo|charlie|echo|delta|foxtrot/i)?.[0]);
    expect(names).toEqual(["Bravo", "Charlie", "Echo", "Delta", "Foxtrot"]);
  });

  test("under 880 wide a row is the mock's one line: the face, and the health words for a row that needs a look (no dot: the owner, 2026-12-08)", async () => {
    windowOf(800);
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 800,
      }),
    );
    expect(container.textContent).not.toContain("@ada");
    expect(container.textContent).not.toContain("80%");
    expect(container.textContent).not.toContain("On track");
    expect(container.textContent).toContain("At risk");
  });

  test("on a phone the ring's slot stays empty and the health word takes the second line, so the name has the room (Mock Verifier, 2026-12-07)", async () => {
    // Sabotage: drop FolderRow's `glyph` and the rings come back here, and this fails.
    projectsLook.redesign = true;
    windowOf(390);
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 390,
      }),
    );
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

  test("beside a panel (mid) a row keeps its name and both faces, and drops the owner's name and the On track word", async () => {
    windowOf(600);
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 600,
      }),
    );
    expect(container.textContent).not.toContain("@ada");
    expect(container.textContent).not.toContain("On track");
    // The cell is there on every row, so the owners' faces stay in line; the face only where somebody has it.
    const cells = testIds(container, "projects-assignee-cell");
    expect(cells).toHaveLength(ENTRIES.length);
    expect(cells.filter((cell) => cell.childElementCount > 0)).toHaveLength(2);
    // Two faces side by side say who is which on hover.
    expect(cells[0]!.getAttribute("title")).toBe("Assignee: @cy");
    expect(testIds(container, "projects-owner-cell")[0]!.getAttribute("title")).toBe("Owner: @ada");
    expect(container.textContent).toContain("At risk");
  });

  // Dev2, 2026-12-17: beside a panel a long blocker had no width cap, pushed the row wider than the List, squeezed the
  // name to nothing and ran across the panel. Sabotage: drop `healthWordsMid` and the words lose their cap.
  test("beside a panel (mid) the health words are held to a column and cut to one line, and give way before the name", async () => {
    windowOf(600);
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 600,
      }),
    );
    const words = testIds(container, "projects-health");
    expect(words.length).toBeGreaterThan(0);
    for (const each of words) expect(getComputedStyle(each).maxWidth).toBe(`${MID_HEALTH_MAX}px`);
    // No wider than the table's own column: at 320 a long blocker squeezed the name beside a panel (A-H28).
    expect(MID_HEALTH_MAX).toBe(COLUMNS.health);
    // The trail gives way before the name does: it shrinks, and the name keeps MID_NAME_MIN.
    for (const trail of testIds(container, "projects-trail")) expect(getComputedStyle(trail).flexShrink).toBe("1");
    const names = [...container.querySelectorAll<HTMLElement>('[data-testid="projects-row"] *')].filter((el) => getComputedStyle(el).minWidth === `${MID_NAME_MIN}px`);
    expect(names.length).toBeGreaterThan(0);
    // It asks for no more than that, so a long name does not shrink the trail and cut "Not started" (A-H28).
    // Sabotage: drop `rowNameYields` and the basis is auto again.
    for (const name of names) expect(getComputedStyle(name).flexBasis).toBe("0px");
  });

  // A-P40: a sentence written as a status took the whole cell and the name was 0 wide. Sabotage: drop the cap.
  test("a row's status word never shrinks, and has a widest", async () => {
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 1280,
      }),
    );
    const words = testIds(container, "projects-status");
    expect(words.length).toBeGreaterThan(0);
    for (const each of words) {
      expect(getComputedStyle(each).flexShrink).toBe("0");
      expect(getComputedStyle(each).maxWidth).toBe(`${STATUS_MAX}px`);
    }
  });

  test("wide, the owner is drawn and the percent is not", async () => {
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 1280,
      }),
    );
    expect(container.textContent).toContain("@ada");
    expect(container.textContent).not.toContain("80%");
  });

  // The status circles are the Board card's concern; the List has no mark of its own, with the redesign on or off.
  test("each project's row has no ring, stalled mark or dot, with the redesign on", async () => {
    projectsLook.redesign = true;
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 1280,
      }),
    );
    expect(container.querySelector('[data-testid^="status-ring-"]')).toBeNull();
    expect(container.querySelector('[data-testid^="status-mark-"]')).toBeNull();
    expect(container.querySelector('[data-testid^="status-dot-"]')).toBeNull();
    expect(testIds(container, "folder-row")).toHaveLength(6);
  });

  // The health words are the Board card's (`cardStatus`) when the page has a lifecycle source; without one, healthOf's words.
  // Sabotage: read healthOf while a lifecycle source is set and the blocked row says "On track", and this fails.
  test("health words: cardStatus's from the project's own lifecycle, healthOf's with no lifecycle source, Done for a done project", () => {
    const alpha = byName("alpha.md");
    const source = { load: async () => null } as unknown as FolderListSource;
    const blocked = { own: true, steps: sheet("code,Code complete,blocking,Ada,,blocked,,,,no crane quote,") };
    expect(healthWordsOf(alpha, NOW, false, source, blocked)).toEqual({ tone: "blocked", words: "Blocked: no crane quote" });
    expect(healthWordsOf(alpha, NOW, false, source, null)).toEqual({ tone: "quiet", words: "Not started" });
    expect(healthWordsOf(alpha, NOW, true, source, blocked)).toEqual({ tone: "done", words: "Done" });
    expect(healthWordsOf(byName("bravo.md"), NOW, false, undefined, null)).toEqual({ tone: "waiting", words: "At risk: Supplier is late" });
    expect(healthWordsOf(alpha, NOW, false, undefined, null)).toEqual({ tone: "track", words: "On track" });
  });

  test("a filter that matches nothing says so", async () => {
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: ["@nobody"], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: false,
        write: null,
        onOpen: () => undefined,
        pageWidth: 1280,
      }),
    );
    expect(testIds(container, "folder-row")).toHaveLength(0);
    expect(testIds(container, "projects-empty")).toHaveLength(1);
  });
});

// Dev, 2026-12-08: "remove the proposal thing". Sabotage: draw any line under a row again and this fails.
describe.each(VERSIONS)("no proposal lines, %s", (_version, List) => {
  test("a row is its one line: nothing proposed, approved or undone under it", async () => {
    const container = await mount((items) =>
      createElement(List, {
        items,
        by: "priority",
        filter: { owner: [], status: [], area: [] },
        onState: () => undefined,
        now: NOW,
        rows: ENTRIES,
        owners: undefined,
        canWrite: true,
        write: () => undefined,
        onOpen: () => undefined,
        pageWidth: 1280,
      }),
    );
    expect(container.textContent).not.toMatch(/proposes|Approve|Decline|changed rank/);
    for (const row of testIds(container, "projects-row")) expect(row.children).toHaveLength(1);
  });
});

test("projects sort by a column, with one that has nothing there last either way", () => {
  const item = (name: string, owner: string | null) => ({ path: `projects/${name}.md`, name, title: name, status: "", updatedAt: null, properties: owner === null ? {} : { owner } }) as unknown as FolderItem;
  const items = [item("one", "@lin"), item("two", null), item("three", "@ada")];
  const order = (dir: "asc" | "desc") => sortedItems(items, { key: "owner", dir }, 0).map((each) => each.path.slice(9, -3));
  expect(order("asc")).toEqual(["three", "one", "two"]);
  expect(order("desc")).toEqual(["one", "three", "two"]);
  expect(sortedItems(items, null, 0)).toBe(items);
});
