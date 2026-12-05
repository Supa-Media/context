/**
 * The Projects page redesign's follow-up (Steve Jobs, 2026-12-04): the count
 * strip's Done pill counts only projects finished in the last 7 days, and the
 * Board's In progress column groups its cards by owner, each group with its
 * count and ranked inside.
 */

import { describe, expect, test } from "@jest/globals";
import { finishedAt, finishedWithin, groupByOwner, RECENT_DAYS } from "../features/console/files/folderPage/ownerGroups";
import { orderByRank, ranksKey, ranksOf } from "../features/console/files/folderPage/rankOrder";

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 11, 5, 9, 0).getTime();

const item = (path: string, properties: Record<string, string | string[]> = {}, updatedAt: number | null = null) => ({ path, properties, updatedAt });

describe("finishedAt", () => {
  test("a finished date wins, then the updated date, then the last save", () => {
    expect(finishedAt(item("a", { finished: "2026-12-01", updated: "2026-11-01" }, NOW))).toBe(new Date(2026, 11, 1).getTime());
    expect(finishedAt(item("b", { updated: "2026-11-30" }, NOW))).toBe(new Date(2026, 10, 30).getTime());
    expect(finishedAt(item("c", {}, NOW - DAY))).toBe(NOW - DAY);
    expect(finishedAt(item("d"))).toBeNull();
  });

  test("a date that is not a day is not a finished date", () => {
    expect(finishedAt(item("a", { finished: "soon" }, 5))).toBe(5);
    expect(finishedAt(item("b", { updated: "2026-02-31" }))).toBeNull();
  });
});

describe("finishedWithin", () => {
  test("counts only what finished in the last 7 days", () => {
    const items = [
      item("today", { updated: "2026-12-05" }),
      item("six", { updated: "2026-11-29" }),
      item("eight", { updated: "2026-11-27" }),
      item("saved", {}, NOW - 2 * DAY),
      item("never"),
    ];
    expect(RECENT_DAYS).toBe(7);
    expect(finishedWithin(items, NOW).map((each) => each.path)).toEqual(["today", "six", "saved"]);
  });
});

describe("groupByOwner", () => {
  test("one group per first owner, biggest first, nobody's last, order kept inside", () => {
    const items = [
      item("1", { owner: "Hermes" }),
      item("2", { owner: "Urkel" }),
      item("3"),
      item("4", { owner: ["hermes", "Urkel"] }),
      item("5", { owner: "Hermes" }),
      item("6", { owner: "Bug Basher" }),
    ];
    const groups = groupByOwner(items);
    expect(groups.map((group) => [group.owner, group.items.map((each) => each.path)])).toEqual([
      ["Hermes", ["1", "4", "5"]],
      ["Bug Basher", ["6"]],
      ["Urkel", ["2"]],
      [null, ["3"]],
    ]);
  });

  test("nothing in, nothing out", () => {
    expect(groupByOwner([])).toEqual([]);
  });
});

describe("the List's rank order", () => {
  const rows = ["alpha", "beta", "gamma", "delta", "epsilon"].map((name) => ({ path: `projects/${name}` }));

  test("ranked rows first, rank 1 first, the rest in the tree's order", () => {
    const ranks = ranksOf([
      { path: "projects/delta", properties: { priority: "1" } },
      { path: "projects/beta", properties: { priority: "#2" } },
      { path: "projects/alpha", properties: { priority: "p0" } },
    ]);
    expect(orderByRank(rows, ranks).map((row) => row.path.slice(9))).toEqual(["delta", "beta", "alpha", "gamma", "epsilon"]);
  });

  test("nothing ranked keeps the very same rows", () => {
    expect(orderByRank(rows, new Map())).toBe(rows);
    expect(orderByRank(rows, null)).toBe(rows);
    expect(orderByRank(rows, new Map([["elsewhere/x", 1]]))).toBe(rows);
  });

  test("the key changes only when the ranks do", () => {
    expect(ranksKey(new Map([["a", 1], ["b", 2]]))).toBe(ranksKey(new Map([["b", 2], ["a", 1]])));
    expect(ranksKey(new Map([["a", 1]]))).not.toBe(ranksKey(new Map([["a", 2]])));
  });
});
