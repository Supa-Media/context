/**
 * The id is what makes a project (Dev, 2026-12-07, part 4 of SUPA-182; `folderPage/projects/projectIds.ts`,
 * `projects/sheetPrs.ts`, docs/decisions/app-and-console/project-ids.md).
 *
 * Sabotage record, each confirmed to fail a case here:
 * - Keeping every Projects-folder item again (`own = items`) failed "a projects-folder note without an id is not on
 *   the List until it gets one".
 * - Dropping the outside notes failed "an id'd note outside the Projects folder is on the List".
 * - Taking the "No status" line out of `healthOf` failed "a project with no status says so".
 * - Drawing only the `prs:` line (no sheet) failed "the panel reads its pull requests from the sheet's project column".
 */

import { describe, expect, test } from "@jest/globals";
import { folderItems, type FolderItem } from "../features/console/files/folderPage/model";
import type { ListNote } from "../features/console/files/listBlock/model";
import { asksForProjectId, isProjectId, projectListItems } from "../features/console/files/folderPage/projects/projectIds";
import { healthOf } from "../features/console/files/folderPage/projects/projectFilters";
import { csvRows, sheetIndex, sheetPrsFor, withLinePrs } from "../features/console/files/folderPage/projects/sheetPrs";
import { prRefsOf } from "../features/console/files/folderPage/projects/prState";
import { newTaskText } from "../features/console/files/folderPage/tasks/taskWrites";

const note = (path: string, properties: ListNote["properties"], updatedAt = 1): ListNote => ({ path, properties, heading: null, lede: null, updatedAt });

const NOTES: ListNote[] = [
  note("projects/menu/about.md", { id: "SUPA-1", status: "in progress" }),
  note("projects/kitchen/about.md", { status: "to do" }),
  note("projects/quick.md", { id: "SUPA-3" }),
  note("projects/loose.md", { status: "done" }),
  note("projects/fresh.md", { id: [], status: "to do" }),
  note("projects/backlog/parked.md", { id: "SUPA-5", status: "backlog" }),
];
const ENTRIES = [
  { kind: "folder" as const, path: "projects/menu", name: "menu" },
  { kind: "folder" as const, path: "projects/kitchen", name: "kitchen" },
  { kind: "folder" as const, path: "projects/backlog", name: "backlog" },
  { kind: "file" as const, path: "projects/quick.md", name: "quick.md" },
  { kind: "file" as const, path: "projects/loose.md", name: "loose.md" },
  { kind: "file" as const, path: "projects/fresh.md", name: "fresh.md" },
];
const OUTSIDE: ListNote[] = [
  note("areas/finance/budget/about.md", { id: "SUPA-9", owner: "ada" }),
  note("resources/plan.md", { id: "SUPA-10", status: "in progress" }),
  note("archive/projects/old/about.md", { id: "SUPA-2", status: "done" }),
  note("projects/menu/about.md", { id: "SUPA-1", status: "in progress" }),
];

const listed = (outside: readonly ListNote[] = OUTSIDE): FolderItem[] =>
  projectListItems("projects", folderItems("projects", ENTRIES, NOTES).items, "projects/backlog", outside, "archive");

describe("what makes a project", () => {
  test("an id like SUPA-12 under any label is one; a bare number, blank or words are not", () => {
    for (const id of ["SUPA-12", "CONTEXT-LC-3", " supa-1 "]) expect(isProjectId(id)).toBe(true);
    for (const id of ["42", "SUPA-", "SUPA-0", "", "twelve", undefined]) expect(isProjectId(id)).toBe(false);
  });

  test("a blank id: line asks for one", () => {
    expect(asksForProjectId({ id: [] })).toBe(true);
    expect(asksForProjectId({ id: "" })).toBe(true);
    expect(asksForProjectId({ status: "to do" })).toBe(false);
    expect(asksForProjectId({ id: "SUPA-1" })).toBe(false);
  });
});

describe("the Projects List reads only the id", () => {
  test("a projects-folder note without an id is not on the List until it gets one", () => {
    const paths = listed([]).map((item) => item.path);
    expect(paths).toEqual(expect.arrayContaining(["projects/menu", "projects/quick.md", "projects/fresh.md", "projects/backlog"]));
    expect(paths).not.toContain("projects/kitchen");
    expect(paths).not.toContain("projects/loose.md");
  });

  test("an id'd note outside the Projects folder is on the List, a front note as its folder; the archive is not", () => {
    const items = listed();
    const paths = items.map((item) => item.path);
    expect(paths).toContain("areas/finance/budget");
    expect(paths).toContain("resources/plan.md");
    expect(paths).not.toContain("archive/projects/old");
    // Its own folder's copy is drawn once.
    expect(paths.filter((path) => path === "projects/menu")).toHaveLength(1);
    const budget = items.find((item) => item.path === "areas/finance/budget")!;
    expect([budget.kind, budget.target, budget.status]).toEqual(["folder", "areas/finance/budget/about.md", ""]);
  });

  test("a project with no status says so, for its owner to fix", () => {
    const budget = listed().find((item) => item.path === "areas/finance/budget")!;
    expect(healthOf({ ...budget, updatedAt: 1 }, 1)).toEqual({ tone: "warn", label: "No status" });
    // It leads the other words: a project with no status is neither stalled nor merely at risk.
    expect(healthOf({ ...budget, properties: { risk: "late" }, updatedAt: 1 }, 1).label).toBe("No status");
  });

  test("a project added on the List asks for its id in its first save", () => {
    const made = newTaskText({ title: "Menu", status: "to do", project: true });
    expect("text" in made && made.text).toBe("---\nid:\nstatus: to do\n---\n\n# Menu\n");
    const task = newTaskText({ title: "Menu", status: "to do" });
    expect("text" in task && task.text).toBe("---\nstatus: to do\n---\n\n# Menu\n");
  });
});

const SHEET = [
  "id,repo,number,title,author,opened,merged,deployed,lines_added,lines_removed,merge_commit,follow_up,branch,project",
  'r1,Supa-Media/context,469,"fetch: a project id reads its project",bb,2026-12-08T04:10:00Z,2026-12-08T04:21:00Z,2026-12-08T04:30:00Z,1,1,a,,b,SUPA-182',
  'r2,Supa-Media/context,470,"CI: every pull request names the project, it serves",bb,2026-12-08T04:11:00Z,2026-12-08T04:23:00Z,,1,1,a,,b,"SUPA-182, SUPA-40"',
  "r3,Supa-Media/context,471,GitHub source: keep the projects,bb,2026-12-08T04:12:00Z,2026-12-08T04:38:00Z,,1,1,a,,b,supa-182",
  "r4,Supa-Media/context,472,Something else,bb,2026-12-08T04:13:00Z,,,1,1,a,,b,SUPA-1820",
  "r5,Supa-Media/tex,677,Tex guard,bb,2026-12-08T04:14:00Z,,,1,1,a,,b,none",
].join("\n");

describe("the panel reads its pull requests from the sheet's project column", () => {
  test("quoted commas, the id among several, any case; a longer id and none are not it", () => {
    expect(csvRows('a,"b,c",d\n"e ""q""",f')).toEqual([["a", "b,c", "d"], ['e "q"', "f"]]);
    const found = sheetPrsFor(SHEET, "SUPA-182");
    expect(found.map((ref) => ref.number)).toEqual([471, 470, 469]);
    expect(found.find((ref) => ref.number === 469)).toEqual({ repo: "Supa-Media/context", number: 469, written: "fetch: a project id reads its project", mark: "live" });
    expect(found.find((ref) => ref.number === 470)?.mark).toBe("merged");
    expect(sheetPrsFor(SHEET, "")).toEqual([]);
    // One index serves every row of the List: SUPA-40 has the pull request it shares with SUPA-182.
    expect(sheetIndex(SHEET).get("SUPA-40")?.map((ref) => ref.number)).toEqual([470]);
  });

  test("the prs: line is the fallback: only what the sheet does not name is added after it", () => {
    const sheet = sheetPrsFor(SHEET, "SUPA-182");
    const line = prRefsOf({ prs: "Supa-Media/context#469, Supa-Media/context#458 (counter), #470" });
    expect(withLinePrs(sheet, line).map((ref) => `${ref.repo}#${ref.number}`)).toEqual([
      "Supa-Media/context#471",
      "Supa-Media/context#470",
      "Supa-Media/context#469",
      "Supa-Media/context#458",
    ]);
    expect(withLinePrs([], line)).toEqual(line);
  });
});
