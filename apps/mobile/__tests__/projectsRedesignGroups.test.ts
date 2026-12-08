/**
 * The Projects page redesign's owner grouping (2026-12-04):
 * groups by first owner, biggest first, nobody last; and the List's rank
 * order (`rankOrder.ts`).
 */

import { describe, expect, test } from "@jest/globals";
import { groupByOwner } from "../features/console/files/folderPage/ownerGroups";
import { orderByRank, ranksKey, ranksOf } from "../features/console/files/folderPage/rankOrder";


const item = (path: string, properties: Record<string, string | string[]> = {}, updatedAt: number | null = null) => ({ path, properties, updatedAt });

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

describe("the List's priority order", () => {
  const rows = ["alpha", "beta", "gamma", "delta", "epsilon"].map((name) => ({ path: `projects/${name}` }));

  test("rows with a priority first, P0 first, the rest in the tree's order", () => {
    const ranks = ranksOf([
      { path: "projects/delta", properties: { priority: "p0" } },
      { path: "projects/beta", properties: { priority: "p2" } },
      { path: "projects/alpha", properties: { priority: "p4" } },
      { path: "projects/gamma", properties: { priority: "1" } },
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
