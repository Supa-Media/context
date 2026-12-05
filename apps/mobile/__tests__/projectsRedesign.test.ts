/**
 * The Projects page redesign behind `projects.redesign` (`projectsLook.ts`):
 * a project's rank (`priority: 3`, 1 = top) and percent (`percent: 80`) are
 * read from its front matter, and with the redesign on, ranked projects sort
 * first. Off, the order is exactly as before: priority, then newest.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { percentOf, rankOf } from "../features/console/files/folderPage/taskProps";
import { compareTasks } from "../features/console/files/folderPage/model";
import { projectsLook } from "../features/console/files/folderPage/projectsLook";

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
