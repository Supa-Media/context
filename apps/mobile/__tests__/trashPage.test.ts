/**
 * The Trash page's words, order and address (`features/console/trash/`,
 * Dev2, 2026-12-29).
 *
 * Sabotage, each confirmed to fail a case here:
 *  - sort by when it was deleted rather than when it goes and the order fails;
 *  - round days down and "Erased in 3 days" reads "2" the morning it has 2.4 left;
 *  - drop `trash: undefined` from the map's open and the two pages are open at once.
 */
import { describe, expect, jest, test } from "@jest/globals";
import { routeMap } from "../features/console/map/live/route";
import { routeTrash, trashFromQuery, trashHref } from "../features/console/trash/TrashRouteContext";
import {
  backLabel,
  daysLeftLabel,
  deletedLine,
  erasedSoon,
  eraseLabel,
  fromLabel,
  sentence,
  soonestFirst,
  trashName,
  type TrashItem,
} from "../features/console/trash/trashCopy";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 17, 12);

const item = (path: string, daysLeft: number, extra: Partial<TrashItem> = {}): TrashItem => ({
  trash: `.context/trash/x/${path}`,
  path,
  kind: "file",
  at: NOW + daysLeft * DAY - 30 * DAY,
  eraseAt: NOW + daysLeft * DAY,
  byYou: true,
  byName: null,
  notes: 1,
  ...extra,
});

describe("what a row says", () => {
  test("its last week says when it is erased, before that a plain count", () => {
    expect(eraseLabel(NOW + 2.4 * DAY, NOW)).toBe("Erased in 3 days");
    expect(eraseLabel(NOW + 0.5 * DAY, NOW)).toBe("Erased in 1 day");
    expect(eraseLabel(NOW - 1, NOW)).toBe("Erased today");
    expect(eraseLabel(NOW + 28 * DAY, NOW)).toBe("28 days left");
    expect(daysLeftLabel(NOW + 3 * DAY, NOW)).toBe("3 days left");
    expect(daysLeftLabel(NOW + 1 * DAY, NOW)).toBe("1 day left");
  });

  test("names and where it was, in the tree's own words", () => {
    expect(trashName({ path: "1-projects/hiring/interview-questions.md", kind: "file" })).toBe("interview-questions");
    expect(trashName({ path: "2-areas/old-onboarding", kind: "folder" })).toBe("old-onboarding");
    expect(fromLabel("1-projects/hiring/q.md")).toBe("from projects / hiring");
    expect(fromLabel("top.md")).toBeNull();
    expect(backLabel("1-projects/hiring/q.md")).toBe("back in projects / hiring");
    expect(backLabel("top.md")).toBe("back in the workspace");
  });

  test("who deleted it, from where, and how many notes a folder took", () => {
    expect(deletedLine(item("1-projects/hiring/q.md", 3))).toBe("deleted by you from projects / hiring");
    expect(deletedLine(item("top.md", 3, { byYou: false, byName: "@ana" }))).toBe("deleted by @ana");
    expect(deletedLine(item("2-areas/rota", 3, { kind: "folder", notes: 12, byYou: false }))).toBe("12 notes, deleted from areas");
    expect(sentence("12 notes, deleted")).toBe("12 notes, deleted");
    expect(sentence("deleted by you")).toBe("Deleted by you");
  });
});

describe("the order", () => {
  test("soonest erased first, with the last seven days marked", () => {
    const rows = soonestFirst([item("a.md", 20), item("b.md", 3), item("c.md", 7), item("d.md", 8)]);
    expect(rows.map((row) => row.path)).toEqual(["b.md", "c.md", "d.md", "a.md"]);
    expect(rows.map((row) => erasedSoon(row.eraseAt, NOW))).toEqual([true, true, false, false]);
  });
});

describe("the address", () => {
  test("only ?trash=1 opens it", () => {
    expect(trashFromQuery("1")).toBe(true);
    expect(trashFromQuery(["1"])).toBe(true);
    expect(trashFromQuery("yes")).toBe(false);
    expect(trashFromQuery(undefined)).toBe(false);
    expect(trashHref("nora")).toBe("/console/@nora?trash=1");
  });

  test("one page in the slot at a time: opening the trash closes the map, and the map closes the trash", () => {
    const setParams = jest.fn();
    routeTrash({ setParams }, false, "ws").openTrash();
    expect(setParams).toHaveBeenLastCalledWith({ trash: "1", map: undefined, settings: undefined });
    routeMap({ setParams, push: jest.fn() }, false).openMap();
    expect(setParams).toHaveBeenLastCalledWith(expect.objectContaining({ map: "1", trash: undefined }));
  });
});
