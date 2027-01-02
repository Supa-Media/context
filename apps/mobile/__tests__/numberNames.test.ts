/**
 * Names with numbers in them sort as a person counts (`compareNames` in `folderRoles.cjs`): chapter 10 after chapter
 * 9, in the order a folder with no setting draws and in both name sorts.
 *
 * SABOTAGE: take `numeric` off the collator and every case but the tie fails.
 */

import { describe, expect, jest, test } from "@jest/globals";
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

  test("plain names sort without asking the system, in the system's own order", () => {
    const system = new Intl.Collator("en", { numeric: true });
    const alphabet = " _-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$abzABZ0019é—";
    let seed = 11;
    const pick = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
    const word = () => Array.from({ length: pick(7) }, () => alphabet[pick(alphabet.length)]).join("");
    for (let n = 0; n < 20_000; n += 1) {
      const a = word();
      const b = n % 3 === 0 ? a.toUpperCase() : word();
      const wanted = Math.sign(system.compare(a, b)) || Math.sign(a.localeCompare(b, "en"));
      if (Math.sign(compareNames(a, b)) !== wanted) throw new Error(`${JSON.stringify([a, b])} sorts unlike the system`);
    }
    const asked = jest.spyOn(Intl.Collator.prototype as { compare: unknown }, "compare", "get");
    compareNames("Week 10.md", "week 9 (draft).md");
    expect(asked).not.toHaveBeenCalled();
    compareNames("Café.md", "Cafe.md");
    expect(asked).toHaveBeenCalled();
    asked.mockRestore();
  });

  test("two names that count the same still have one order", () => {
    expect(compareNames("Day 1", "Day 01")).not.toBe(0);
    expect(Math.sign(compareNames("Day 1", "Day 01"))).toBe(-Math.sign(compareNames("Day 01", "Day 1")));
  });
});
