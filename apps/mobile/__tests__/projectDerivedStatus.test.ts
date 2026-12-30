/**
 * @jest-environment jsdom
 */

/**
 * Single-source-of-truth project status derivation from lifecycle.csv and the
 * Projects List UI updates (SUPA-260; Steve Jobs, t_iict, 2026-12-19):
 * - deriveProjectStatus covers all 6 rules including manual overrides.
 * - Verifying quick-filter chip sits next to In progress.
 * - Priority grouping renders the derived status label on every row (wide & phone).
 * - Finished projects leave the active count and sit under Finished.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { RowExtrasProvider, rowExtras } from "../features/console/files/folderPage/rowExtras";
import { folderItems, type FolderItem } from "../features/console/files/folderPage/model";
import { deriveProjectStatus, parseLifecycle } from "../features/console/files/folderPage/projects/lifecycle";
import { formatStatusLabel, inQuick, quickCounts, QUICKS, type ProjectRow } from "../features/console/files/folderPage/projects/projectFilters";
import { RankedList } from "../features/console/files/folderPage/projects/RankedList";
import { projectsLook, setProjectsRedesign } from "../features/console/files/folderPage/projectsLook";
import type { FolderListSource, ListNote } from "../features/console/files/listBlock/model";
import type { FileEntry } from "../features/console/files/types";

const HEAD = "id,step,type,owner,approvers,state,by,at,approved,note,due";
const csv = (...rows: string[]) => [HEAD, ...rows].join("\n");
const steps = (...rows: string[]) => parseLifecycle(csv(...rows));

describe("deriveProjectStatus (single source of truth from lifecycle.csv)", () => {
  test("every row done or skipped -> finished (ignoring stale about.md status)", () => {
    const doneSheet = steps(
      "brief,Write the brief,blocking,Ada,,done,,,,,",
      "code,Code complete,blocking,Ada,,done,,,,,",
      "ux,UX review,verification,Ada,,skipped,,,,,",
      "qa,QA,verification,Ada,,done,,,,,",
      "live,Live,blocking,Ada,,done,,,,,",
    );
    expect(deriveProjectStatus(doneSheet, "in progress")).toBe("finished");
    expect(deriveProjectStatus(doneSheet, "to do")).toBe("finished");
    expect(deriveProjectStatus(doneSheet, "")).toBe("finished");
  });

  test("code done and any verify step (ux, qa, live) not done/skipped -> verifying", () => {
    const qaActive = steps(
      "brief,Write the brief,blocking,Ada,,done,,,,,",
      "code,Code complete,blocking,Ada,,done,,,,,",
      "ux,UX review,verification,Ada,,skipped,,,,,",
      "qa,QA,verification,Ada,,active,,,,,",
      "live,Live,blocking,Ada,,waiting,,,,,",
    );
    expect(deriveProjectStatus(qaActive, "in progress")).toBe("verifying");

    const liveWaiting = steps(
      "brief,Write the brief,blocking,Ada,,done,,,,,",
      "code,Code complete,blocking,Ada,,done,,,,,",
      "ux,UX review,verification,Ada,,done,,,,,",
      "qa,QA,verification,Ada,,done,,,,,",
      "live,Live,blocking,Ada,,waiting,,,,,",
    );
    expect(deriveProjectStatus(liveWaiting, "in progress")).toBe("verifying");

    const uxBlocked = steps(
      "brief,Write the brief,blocking,Ada,,done,,,,,",
      "code,Code complete,blocking,Ada,,done,,,,,",
      "ux,UX review,verification,Ada,,blocked,,,,needs mock,",
      "qa,QA,verification,Ada,,done,,,,,",
      "live,Live,blocking,Ada,,waiting,,,,,",
    );
    expect(deriveProjectStatus(uxBlocked, "Stalled")).toBe("verifying");
  });

  test("an active row only advances projects still open", () => {
    const codeActive = steps(
      "brief,Write the brief,blocking,Ada,,done,,,,,",
      "code,Code complete,blocking,Ada,,active,,,,,",
      "qa,QA,verification,Ada,,waiting,,,,,",
      "live,Live,blocking,Ada,,waiting,,,,,",
    );
    expect(deriveProjectStatus(codeActive, "finished")).toBe("finished");
    expect(deriveProjectStatus(codeActive, " Backlog ")).toBe("backlog");
    expect(deriveProjectStatus(codeActive, "to do")).toBe("in progress");

    const briefActive = steps(
      "brief,Write the brief,blocking,Ada,,active,,,,,",
      "code,Code complete,blocking,Ada,,waiting,,,,,",
    );
    expect(deriveProjectStatus(briefActive, "not started")).toBe("in progress");
  });

  test("no row started -> not started; blocked or waiting alone does not change status", () => {
    const noneStarted = steps(
      "brief,Write the brief,blocking,Ada,,waiting,,,,,",
      "code,Code complete,blocking,Ada,,waiting,,,,,",
    );
    expect(deriveProjectStatus(noneStarted, "in progress")).toBe("not started");

    const onlyBlocked = steps(
      "brief,Write the brief,blocking,Ada,,blocked,,,,waiting on owner,",
      "code,Code complete,blocking,Ada,,waiting,,,,,",
    );
    expect(deriveProjectStatus(onlyBlocked, "in progress")).toBe("not started");
  });

  test("explicit closure and backlog decisions win over lifecycle rows", () => {
    const allDone = steps("brief,Write the brief,blocking,Ada,,done,,,,,", "live,Live,blocking,Ada,,done,,,,,");
    const verifying = steps("code,Code complete,blocking,Ada,,done,,,,,", "qa,QA,verification,Ada,,active,,,,,");

    expect(deriveProjectStatus(allDone, "backlog")).toBe("backlog");
    expect(deriveProjectStatus(verifying, " Finished ")).toBe("finished");
    expect(deriveProjectStatus(allDone, "parked")).toBe("parked");
    expect(deriveProjectStatus(verifying, "Parked")).toBe("parked");
    expect(deriveProjectStatus(allDone, "canceled")).toBe("canceled");
    expect(deriveProjectStatus(verifying, "Canceled")).toBe("canceled");
  });

  test("projects without their own lifecycle.csv fall back to about.md status", () => {
    expect(deriveProjectStatus(null, "in progress")).toBe("in progress");
    expect(deriveProjectStatus([], "verifying")).toBe("verifying");
  });
});

describe("Verifying chip and formatStatusLabel", () => {
  const NOW = new Date(2026, 11, 18, 12).getTime();
  const isDone = (status: string) => status.toLowerCase() === "finished";
  const row = (path: string, status: string, priority?: string): ProjectRow => ({
    path,
    label: path,
    status,
    properties: priority ? { priority } : {},
    updatedAt: NOW,
  });

  test("QUICKS places verifying right next to in progress", () => {
    expect(QUICKS).toEqual(["active", "progress", "verifying", "todo", "attention", "nopriority"]);
  });

  test("quickCounts counts verifying projects and excludes finished and backlog from active", () => {
    const rows = [
      row("projects/a", "in progress", "p0"),
      row("projects/b", "verifying", "p1"),
      row("projects/c", "not started", "p1"),
      row("projects/d", "finished", "p0"),
      row("projects/e", "Backlog", "p0"),
    ];
    expect(quickCounts(rows, NOW, isDone).map((each) => each.label)).toEqual([
      "3 active",
      "1 in progress",
      "1 verifying",
      "1 to do",
      "0 need attention",
      "0 no priority",
    ]);
    expect(inQuick(rows[1]!, "verifying", NOW, isDone)).toBe(true);
    expect(inQuick(rows[3]!, "active", NOW, isDone)).toBe(false);
    expect(inQuick(rows[3]!, "verifying", NOW, isDone)).toBe(false);
  });

  test("formatStatusLabel capitalizes derived statuses cleanly", () => {
    expect(formatStatusLabel("verifying")).toBe("Verifying");
    expect(formatStatusLabel("finished")).toBe("Finished");
    expect(formatStatusLabel("in progress")).toBe("In progress");
    expect(formatStatusLabel("not started")).toBe("Not started");
    expect(formatStatusLabel("")).toBe("");
  });
});

describe("RankedList with lifecycle.csv derivation", () => {
  const NOW = new Date(2026, 11, 18, 12).getTime();
  const FOLDER = "projects";

  const roots: (() => void)[] = [];
  afterEach(() => {
    while (roots.length > 0) roots.pop()!();
    document.body.innerHTML = "";
    setProjectsRedesign(null as unknown as boolean);
    projectsLook.redesign = false;
  });

  beforeEach(() => {
    Object.defineProperty(document.documentElement, "clientWidth", { value: 1280, configurable: true });
    Object.defineProperty(document.documentElement, "clientHeight", { value: 800, configurable: true });
    window.dispatchEvent(new Event("resize"));
  });

  const makeEntries = (slugs: string[]): FileEntry[] =>
    slugs.map((slug) => ({
      kind: "folder",
      path: `${FOLDER}/${slug}`,
      name: slug,
      visibility: "team",
      inherited: "team",
      exception: false,
      readOnly: false,
    }));

  const makeNotes = (defs: { slug: string; status: string; priority?: string }[]): ListNote[] =>
    defs.map(({ slug, status, priority }) => ({
      path: `${FOLDER}/${slug}/about.md`,
      properties: { status, ...(priority ? { priority } : {}) },
      updatedAt: NOW,
      heading: slug,
    }));

  async function mountList(items: FolderItem[], entries: FileEntry[], source: FolderListSource, pageWidth = 1280) {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container, { onUncaughtError: () => {}, onCaughtError: () => {} });
    roots.push(() => {
      act(() => root.unmount());
      container.remove();
    });
    const extras = rowExtras(items, () => "not-started", () => ({ kind: "nobody" }));
    await act(async () => {
      root.render(
        createElement(SafeAreaProvider, {
          initialMetrics: { frame: { x: 0, y: 0, width: pageWidth, height: 800 }, insets: { top: 0, left: 0, right: 0, bottom: 0 } },
          children: createElement(RowExtrasProvider, {
            extras,
            children: createElement(RankedList, {
              items,
              by: "priority",
              filter: { owner: [], status: [], area: [] },
              onState: () => undefined,
              now: NOW,
              rows: entries,
              owners: undefined,
              canWrite: false,
              write: null,
              onOpen: () => undefined,
              pageWidth,
              doneWords: ["finished"],
              lifecycleSource: source,
            }),
          }),
        }),
      );
    });
    // Flush async lifecycle reads
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    return container;
  }

  const testIds = (container: HTMLElement, testID: string) => [...container.querySelectorAll<HTMLElement>(`[data-testid="${testID}"]`)];

  test("derives finished & verifying from lifecycle.csv, drops finished from active count, filters on Verifying chip, and shows status labels in Priority view (wide & phone)", async () => {
    const slugs = ["tex-approval-replies", "verify-proj", "building-proj", "parked-proj"];
    const entries = makeEntries(slugs);
    const notes = makeNotes([
      // Stale about.md says "in progress", but lifecycle.csv has all rows done -> derived "finished"
      { slug: "tex-approval-replies", status: "in progress", priority: "p1" },
      // Stale about.md says "in progress", but code is done + live is waiting -> derived "verifying"
      { slug: "verify-proj", status: "in progress", priority: "p0" },
      // In progress
      { slug: "building-proj", status: "to do", priority: "p1" },
      // Manual parked override wins even though all rows are done
      { slug: "parked-proj", status: "parked", priority: "p1" },
    ]);
    const items = folderItems(FOLDER, entries, notes).items;

    const bodies = new Map<string, string>([
      [
        "projects/tex-approval-replies/lifecycle.csv",
        csv(
          "brief,Write the brief,blocking,Ada,,done,,,,,",
          "code,Code complete,blocking,Ada,,done,,,,,",
          "qa,QA,verification,Ada,,done,,,,,",
          "live,Live,blocking,Ada,,done,,,,,",
        ),
      ],
      [
        "projects/verify-proj/lifecycle.csv",
        csv(
          "brief,Write the brief,blocking,Ada,,done,,,,,",
          "code,Code complete,blocking,Ada,,done,,,,,",
          "ux,UX review,verification,Ada,,skipped,,,,,",
          "qa,QA,verification,Ada,,done,,,,,",
          "live,Live,blocking,Ada,,active,,,,,",
        ),
      ],
      [
        "projects/building-proj/lifecycle.csv",
        csv(
          "brief,Write the brief,blocking,Ada,,done,,,,,",
          "code,Code complete,blocking,Ada,,active,,,,,",
          "live,Live,blocking,Ada,,waiting,,,,,",
        ),
      ],
      [
        "projects/parked-proj/lifecycle.csv",
        csv("brief,Write the brief,blocking,Ada,,done,,,,,", "live,Live,blocking,Ada,,done,,,,,"),
      ],
    ]);

    const source = {
      load: async () => null,
      readBody: async (path: string) => {
        const text = bodies.get(path);
        return text === undefined ? null : { text };
      },
    } as unknown as FolderListSource;

    for (const width of [1280, 390]) {
      const container = await mountList(items, entries, source, width);
      const chips = testIds(container, "projects-counts")[0]!;
      // 3 active (tex-approval-replies left the active count!), 1 in progress, 1 verifying
      expect(chips.textContent).toBe("3 active1 in progress1 verifying0 to do0 need attention0 no priority");

      // Priority group heads include Finished · 1
      const heads = testIds(container, "projects-group-head").map((h) => h.textContent);
      expect(heads).toContain("Finished · 1");

      // Every row in Priority view shows its derived status label (including Verifying, Finished, In progress, Parked)
      const statusLabels = testIds(container, "projects-status").map((el) => el.textContent);
      expect(statusLabels).toContain("Verifying");
      expect(statusLabels).toContain("Finished");
      expect(statusLabels).toContain("In progress");
      expect(statusLabels).toContain("Parked");

      // Clicking Verifying chip filters to only verify-proj
      await act(async () => {
        testIds(container, "projects-count-verifying")[0]!.click();
      });
      const rows = testIds(container, "folder-row");
      expect(rows).toHaveLength(1);
      expect(rows[0]!.textContent).toContain("Verify proj");
    }
  });
});
