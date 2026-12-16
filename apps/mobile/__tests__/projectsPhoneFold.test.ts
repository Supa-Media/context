import { describe, expect, it } from "@jest/globals";
import { foldLowPriorities, OTHER_PRIORITY_GROUP, type ProjectGroup } from "../features/console/files/folderPage/projects/projectFilters";

const group = (key: string, items: string[]): ProjectGroup<string> => ({ key, label: key.toUpperCase(), count: items.length, items });

describe("phone List names only P0 and P1 (the approved mock, 2026-12-09)", () => {
  it("folds P2-P4 rows under one Other head, in their place, dropping empty heads", () => {
    const folded = foldLowPriorities([group("p0", ["a"]), group("p1", []), group("p2", ["b"]), group("p3", []), group("p4", ["c"]), group("none", ["d"])]);
    expect(folded.map((each) => each.key)).toEqual(["p0", "p1", OTHER_PRIORITY_GROUP, "none"]);
    expect(folded[2]).toMatchObject({ label: "Other", count: 2, items: ["b", "c"] });
  });
  it("adds no Other head when nothing sits below P1", () => {
    expect(foldLowPriorities([group("p0", ["a"]), group("p2", []), group("finished", ["z"])]).map((each) => each.key)).toEqual(["p0", "finished"]);
  });
});
