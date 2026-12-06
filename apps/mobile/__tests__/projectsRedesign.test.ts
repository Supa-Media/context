/**
 * The Projects page redesign (`projectsLook.ts`), launched for everyone:
 * a project's rank (`priority: 3`, 1 = top) and percent (`percent: 80`) are
 * read from its front matter, and with the redesign on, ranked projects sort
 * first. Off, the order is exactly as before: priority, then newest.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { percentOf, rankOf } from "../features/console/files/folderPage/taskProps";
import { compareTasks } from "../features/console/files/folderPage/model";
import { projectsLook } from "../features/console/files/folderPage/projectsLook";
import { daysAgo, filterProjects, groupProjects, healthOf, prsOf, projectName, quickCounts, shortAgo, type ProjectRow } from "../features/console/files/folderPage/projects/projectFilters";

afterEach(() => {
  projectsLook.redesign = false;
});

describe("rankOf", () => {
  test("a whole number from 1 is a rank, with or without #", () => {
    expect(rankOf({ priority: "1" })).toBe(1);
    expect(rankOf({ priority: "#12" })).toBe(12);
    expect(rankOf({ priority: " 3 " })).toBe(3);
  });

  test("p0 to p3, 0, blank, words and fractions are not ranks", () => {
    for (const priority of ["p0", "p3", "0", "", "high", "1.5", "-2", "12345"]) expect(rankOf({ priority })).toBeNull();
    expect(rankOf({})).toBeNull();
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

describe("compareTasks with the redesign", () => {
  const item = (priority: string, updatedAt: number) => ({ priority: null, updatedAt, properties: { priority } });

  test("off: rank numbers do not change the order, newest first", () => {
    const sorted = [item("2", 3), item("1", 2), item("", 1)].sort(compareTasks);
    expect(sorted.map((each) => each.updatedAt)).toEqual([3, 2, 1]);
  });

  test("on: ranked first by rank, then the unranked newest first", () => {
    projectsLook.redesign = true;
    const sorted = [item("", 5), item("3", 1), item("1", 2), item("", 9), item("2", 3)].sort(compareTasks);
    expect(sorted.map((each) => each.properties.priority || `new${each.updatedAt}`)).toEqual(["1", "2", "3", "new9", "new5"]);
  });

  test("on: two unranked items still sort by priority and time, never NaN", () => {
    projectsLook.redesign = true;
    expect(compareTasks({ priority: 0, updatedAt: 1, properties: {} }, { priority: 2, updatedAt: 9, properties: {} })).toBeLessThan(0);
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
    expect(healthOf(project("a", { status: "Stalled", properties: { risk: "vendor" } }), NOW)).toEqual({ tone: "crit", label: "Stalled" });
  });

  test("a risk written in the front matter is a warning", () => {
    expect(healthOf(project("a", { properties: { risk: "the deadline" } }), NOW)).toEqual({ tone: "warn", label: "At risk" });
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
    project("projects/b", { properties: { priority: "2" }, updatedAt: NOW - DAY_MS }),
    project("projects/a", { properties: { priority: "1" }, updatedAt: NOW - 3 * DAY_MS }),
    project("projects/c", { updatedAt: NOW - 5 * DAY_MS }),
    project("projects/d", { updatedAt: NOW - DAY_MS }),
  ];

  test("by rank: Ranked by rank, then Needs a rank newest first, each with its count", () => {
    const groups = groupProjects(ranked, "rank");
    expect(groups.map((group) => [group.label, group.count, group.items.map((each) => each.path)])).toEqual([
      ["Ranked", 2, ["projects/a", "projects/b"]],
      ["Needs a rank", 2, ["projects/d", "projects/c"]],
    ]);
  });

  test("by rank: an unranked finished project sits under Finished, not Needs a rank", () => {
    const rows = [...ranked, project("projects/e", { status: "finished", updatedAt: NOW })];
    const groups = groupProjects(rows, "rank", (status) => status === "finished");
    expect(groups.map((group) => [group.label, group.count, group.items.map((each) => each.path)])).toEqual([
      ["Ranked", 2, ["projects/a", "projects/b"]],
      ["Needs a rank", 2, ["projects/d", "projects/c"]],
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
    expect(groupProjects([], "rank")).toEqual([]);
    expect(groupProjects([project("projects/a")], "rank").map((group) => group.label)).toEqual(["Needs a rank"]);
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
      project("a", { status: "in progress", properties: { priority: "1" } }),
      project("b", { status: "to do" }),
      project("c", { status: "done" }),
    ];
    expect(quickCounts(rows, NOW, (status) => status === "done").map((each) => each.label)).toEqual(["2 active", "1 in progress", "1 to do", "0 need attention", "1 not ranked"]);
  });
});
