/**
 * Names with numbers in them sort as a person counts (`compareNames` in `folderRoles.cjs`): chapter 10 after chapter
 * 9, in the order a folder with no setting draws and in both name sorts.
 *
 * SABOTAGE: take `numeric` off the collator and every case but the tie fails.
 */

import { describe, expect, test } from "@jest/globals";
import { compareListingEntries, compareNames } from "@context/shared/src/folderRoles.cjs";
import { sortEntries } from "@context/shared/src/listingSort.cjs";

const file = (name: string) => ({ kind: "file" as const, name, path: `Book/${name}` });
const chapters = ["2 Kings 10.md", "2 Kings 2.md", "2 Kings 1.md", "2 Kings 9.md", "2 Kings 11.md"].map(file);
const counted = ["2 Kings 1.md", "2 Kings 2.md", "2 Kings 9.md", "2 Kings 10.md", "2 Kings 11.md"];
const names = (rows: readonly { name: string }[]) => rows.map((row) => row.name);

describe("numbers in names", () => {
  test("a folder with no setting", () => {
    expect(names([...chapters].sort((a, b) => compareListingEntries("Book", a, b)))).toEqual(counted);
  });

  test("Name, A to Z and Name, Z to A", () => {
    expect(names(sortEntries("Book", chapters, "name-asc"))).toEqual(counted);
    expect(names(sortEntries("Book", chapters, "name-desc"))).toEqual([...counted].reverse());
  });

  test("two names that count the same still have one order", () => {
    expect(compareNames("Day 1", "Day 01")).not.toBe(0);
    expect(Math.sign(compareNames("Day 1", "Day 01"))).toBe(-Math.sign(compareNames("Day 01", "Day 1")));
  });
});
