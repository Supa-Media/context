/**
 * The Projects page redesign (`projectsLook.ts`), launched for everyone:
 * a project's priority (`priority: p1`, P0 to P4; Dev, 2026-12-08, replacing the
 * rank) and percent (`percent: 80`) are read from its front matter, and
 * projects sort P0 first, then newest.
 */

import { describe, expect, test } from "@jest/globals";
import { percentOf, priorityOf, priorityWord } from "../features/console/files/folderPage/taskProps";
import { compareTasks } from "../features/console/files/folderPage/model";
import { daysAgo, filterProjects, groupProjects, healthOf, prsOf, projectName, quickCounts, shortAgo, type ProjectRow } from "../features/console/files/folderPage/projects/projectFilters";


describe("priorityOf", () => {
  test("p0 to p4 in any case is a priority, shown as P0 to P4", () => {
    expect(priorityOf({ priority: "p0" })).toBe(0);
    expect(priorityOf({ priority: "P4" })).toBe(4);
    expect(priorityOf({ priority: " p2 " })).toBe(2);
    expect([0, 1, 2, 3, 4].map((each) => priorityWord(each as 0))).toEqual(["P0", "P1", "P2", "P3", "P4"]);
    expect(priorityWord(null)).toBe("No priority");
  });

  // A rank number is no priority: Sabotage: read "3" as p3 and this fails.
  test("a rank number, p5, blank and words are no priority", () => {
    for (const priority of ["1", "3", "#2", "p5", "", "high"]) expect(priorityOf({ priority })).toBeNull();
    expect(priorityOf({})).toBeNull();
  });
});

describe("percentOf", () => {
  test("a whole 0 to 100, words after the number dropped", () => {
    expect(percentOf({ percent: "80" })).toBe(80);
    expect(percentOf({ percent: "0" })).toBe(0);
    expect(percentOf({ percent: "100%" })).toBe(100);
    expect(percentOf({ percent: "90 (unverified basis)" })).toBe(90);
  });

  test("unknown, nothing, over 100 and words first are no percent", () => {
    for (const percent of ["unknown", "", "101", "about 50", "5O"]) expect(percentOf({ percent })).toBeNull();
    expect(percentOf({})).toBeNull();
  });
});

describe("compareTasks", () => {
  test("P0 first, P4 before no priority, then newest first", () => {
    const item = (priority: 0 | 1 | 2 | 3 | 4 | null, updatedAt: number) => ({ priority, updatedAt });
    const sorted = [item(null, 9), item(4, 1), item(0, 2), item(null, 5), item(2, 3)].sort(compareTasks);
    expect(sorted.map((each) => (each.priority === null ? `none${each.updatedAt}` : `p${each.priority}`))).toEqual(["p0", "p2", "p4", "none9", "none5"]);
  });
});

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 11, 5, 9, 0).getTime();

/** A project row as the List sees it: what the test sets, and the rest empty. */
const project = (path: string, extra: Partial<ProjectRow> & { properties?: Record<string, string | string[]> } = {}): ProjectRow => ({
  path,
  label: path.slice(path.lastIndexOf("/") + 1),
  status: "In progress",
  properties: {},
  updatedAt: NOW,
  ...extra,
});

describe("healthOf", () => {
  test("stalled is critical, and wins over a risk", () => {
    expect(healthOf(project("a", { status: "Stalled", properties: { risk: "vendor" } }), NOW)).toEqual({ tone: "crit", label: "Blocked: vendor" });
  });

  test("a risk written in the front matter is a warning", () => {
    expect(healthOf(project("a", { properties: { risk: "the deadline" } }), NOW)).toEqual({ tone: "warn", label: "At risk: the deadline" });
  });

  test("not updated for 3 days or more says No update Nd; 2 is still on track (the approved mock)", () => {
    expect(healthOf(project("a", { updatedAt: NOW - 3 * DAY_MS }), NOW)).toEqual({ tone: "warn", label: "No update 3d" });
    expect(healthOf(project("a", { updatedAt: NOW - 2 * DAY_MS }), NOW)).toEqual({ tone: "ok", label: "On track" });
  });

  test("no date to go on is on track, not quiet", () => {
    expect(healthOf(project("a", { updatedAt: null }), NOW)).toEqual({ tone: "ok", label: "On track" });
  });
});

describe("daysAgo", () => {
  test("today, one day, then a count, by calendar day", () => {
    expect(daysAgo(NOW, NOW)).toBe("today");
    expect(daysAgo(new Date(2026, 11, 5, 0, 5).getTime(), NOW)).toBe("today");
    expect(daysAgo(new Date(2026, 11, 4, 23, 59).getTime(), NOW)).toBe("1 day ago");
    expect(daysAgo(new Date(2026, 11, 2, 12, 0).getTime(), NOW)).toBe("3 days ago");
  });

  test("a time in the future is today", () => {
    expect(daysAgo(NOW + DAY_MS, NOW)).toBe("today");
  });
});

describe("filterProjects", () => {
  const items = [
    project("projects/a", { status: "In progress", properties: { owner: "@ada" } }),
    project("projects/b", { status: "Not started", properties: { owner: ["@bo", "@ada"] } }),
    project("projects/c", { status: "In progress", properties: {} }),
  ];
  const none = { owner: [], status: [], area: [] };

  test("an empty filter keeps everything, in order", () => {
    expect(filterProjects(items, none).map((each) => each.path)).toEqual(["projects/a", "projects/b", "projects/c"]);
  });

  test("owner matches any owner, any case; \"\" means nobody", () => {
    expect(filterProjects(items, { ...none, owner: ["@ADA"] }).map((each) => each.path)).toEqual(["projects/a", "projects/b"]);
    expect(filterProjects(items, { ...none, owner: [""] }).map((each) => each.path)).toEqual(["projects/c"]);
  });

  test("status and owner together must both hold", () => {
    expect(filterProjects(items, { owner: ["@ada"], status: ["In progress"], area: [] }).map((each) => each.path)).toEqual(["projects/a"]);
  });

  test("area without one is \"No area\"", () => {
    expect(filterProjects(items, { ...none, area: ["No area"] }).map((each) => each.path)).toEqual(["projects/a", "projects/b", "projects/c"]);
  });
});

describe("groupProjects", () => {
  const ranked = [
    project("projects/b", { properties: { priority: "p2" }, updatedAt: NOW - DAY_MS }),
    project("projects/a", { properties: { priority: "p0" }, updatedAt: NOW - 3 * DAY_MS }),
    project("projects/c", { updatedAt: NOW - 5 * DAY_MS }),
    project("projects/d", { updatedAt: NOW - DAY_MS }),
  ];

  test("by priority: P0 first, then each priority with something in it, then No priority newest first", () => {
    const groups = groupProjects(ranked, "priority");
    expect(groups.map((group) => [group.label, group.count, group.items.map((each) => each.path)])).toEqual([
      ["P0", 1, ["projects/a"]],
      ["P2", 1, ["projects/b"]],
      ["No priority", 2, ["projects/d", "projects/c"]],
    ]);
  });

  test("by priority: inside a group, most recently updated first", () => {
    const rows = [project("projects/x", { properties: { priority: "p1" }, updatedAt: NOW - 4 * DAY_MS }), project("projects/y", { properties: { priority: "p1" }, updatedAt: NOW })];
    expect(groupProjects(rows, "priority")[0]!.items.map((each) => each.path)).toEqual(["projects/y", "projects/x"]);
  });

  test("by priority: a finished project sits under Finished whatever its priority", () => {
    const rows = [...ranked, project("projects/e", { status: "finished", properties: { priority: "p0" }, updatedAt: NOW })];
    const groups = groupProjects(rows, "priority", (status) => status === "finished");
    expect(groups.map((group) => [group.label, group.count, group.items.map((each) => each.path)])).toEqual([
      ["P0", 1, ["projects/a"]],
      ["P2", 1, ["projects/b"]],
      ["No priority", 2, ["projects/d", "projects/c"]],
      ["Finished", 1, ["projects/e"]],
    ]);
  });

  test("by status: one group per status in the order the rows came", () => {
    const rows = [project("projects/x", { status: "In progress" }), project("projects/y", { status: "Done" }), project("projects/z", { status: "In progress" })];
    expect(groupProjects(rows, "status").map((group) => [group.label, group.count])).toEqual([
      ["In progress", 2],
      ["Done", 1],
    ]);
  });

  test("by owner: one group per first owner, nobody last", () => {
    const rows = [project("projects/x", { properties: { owner: "@bo" } }), project("projects/y"), project("projects/z", { properties: { owner: "@bo" } })];
    expect(groupProjects(rows, "owner").map((group) => [group.label, group.count])).toEqual([
      ["@bo", 2],
      ["No owner", 1],
    ]);
  });

  test("by area: rows in one area share a group, and no area is \"No area\"", () => {
    const rows = [project("projects/x", { properties: { area: "areas/health" } }), project("projects/y"), project("projects/z", { properties: { area: "areas/health" } })];
    expect(groupProjects(rows, "area").map((group) => [group.label === "No area", group.count])).toEqual([
      [false, 2],
      [true, 1],
    ]);
  });

  test("a group with nothing in it is left out", () => {
    expect(groupProjects([], "priority")).toEqual([]);
    expect(groupProjects([project("projects/a")], "priority").map((group) => group.label)).toEqual(["No priority"]);
  });
});

describe("projectName, shortAgo, prsOf and quickCounts (the approved mock, Dev2 2026-12-06)", () => {
  test("a project is its name: line, else its folder's name in words", () => {
    expect(projectName({ path: "projects/tex-context-usage", properties: {} })).toBe("Tex context usage");
    expect(projectName({ path: "projects/v2l-chat-issues/about.md", properties: {} })).toBe("V2L chat issues");
    expect(projectName({ path: "projects/ci-minutes-budget", properties: {} })).toBe("CI minutes budget");
    expect(projectName({ path: "projects/standardized-ui", properties: { name: "Standardized UI" } })).toBe("Standardized UI");
  });

  test("Updated is today or Nd", () => {
    expect(shortAgo(NOW, NOW)).toBe("today");
    expect(shortAgo(NOW - 3 * DAY_MS, NOW)).toBe("3d");
  });

  test("prs: names pull requests by number, in a line or a list", () => {
    expect(prsOf({ properties: { prs: "#268, #279" } })).toEqual([268, 279]);
    expect(prsOf({ properties: { prs: ["268", "268"] } })).toEqual([268]);
    expect(prsOf({ properties: {} })).toEqual([]);
  });

  test("the chips count active projects only; a finished one counts in none", () => {
    const rows = [
      project("a", { status: "in progress", properties: { priority: "p1" } }),
      project("b", { status: "to do" }),
      project("c", { status: "done" }),
    ];
    expect(quickCounts(rows, NOW, (status) => status === "done").map((each) => each.label)).toEqual(["2 active", "1 in progress", "0 verifying", "1 to do", "0 need attention", "1 no priority"]);
  });
});
