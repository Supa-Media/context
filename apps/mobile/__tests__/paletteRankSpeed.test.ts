/**
 * ⌘K stays quick in a workspace of 30,000 notes, and finds what it always did.
 *
 * `rank` runs on every letter over every name the console has loaded. Scoring
 * each name in full held the browser for most of a second a letter in a real
 * workspace that size (Dev, 2027-01-01), so `paletteRank.ts` skips the names
 * that cannot be drawn. `inFull` is the rule without the skipping: every name
 * banded, every name's letters scored, everything sorted. The two must agree
 * on every row, and `rank` must do it in a fraction of the time.
 *
 * Fixtures are obviously fake; this repository is public.
 */

import { describe, expect, test } from "@jest/globals";
import { nameBand, nameQuery } from "../features/console/files/noteChoices";
import {
  fuzzyMatch,
  itemsFromListings,
  noteItem,
  rank,
  type ListingRows,
  type PaletteItem,
  type PreparedNames,
} from "../features/console/files/palette";
import type { FileEntry, FolderListing } from "../features/console/files/types";

function inFull(query: string, items: readonly PaletteItem[], limit: number): [string, number][] {
  const asked = nameQuery(query);
  const all: { item: PaletteItem; score: number }[] = [];
  for (const item of items) {
    const label = fuzzyMatch(query, item.label);
    const name = item.name === undefined ? null : fuzzyMatch(query, item.name);
    const bands = (item.kind === "note" ? [item.id, item.label] : [item.label])
      .map((text) => nameBand(asked, text))
      .filter((band) => band >= 0);
    if (bands.length === 0 && label === null && name === null) continue;
    const band = bands.length === 0 ? 0 : (5 - Math.min(...bands)) * 100_000;
    all.push({ item, score: band + Math.max(label?.score ?? 0, name?.score ?? 0) });
  }
  const order = (a: string, b: string) => (a === b ? 0 : a < b ? -1 : 1);
  all.sort(
    (a, b) =>
      b.score - a.score ||
      a.item.label.length - b.item.label.length ||
      order(a.item.label, b.item.label) ||
      order(a.item.id, b.item.id),
  );
  return all.slice(0, limit).map(({ item, score }) => [item.id, score]);
}

/** The same numbers every run. */
function numbers(seed: number): (below: number) => number {
  let at = seed;
  return (below) => {
    at = (at * 48271) % 2147483647;
    return at % below;
  };
}

describe("rank finds what scoring every name in full finds", () => {
  const next = numbers(7);
  const words = ["context", "engine", "mail", "2026-12-24", "run-10", "Café", "İstanbul", "Σας", "a b", "q3", "Deut32", "s", "README", "x.y", "proj", "search_index", "é"];
  const name = () => Array.from({ length: 1 + next(4) }, () => words[next(words.length)]).join(["-", " ", "_", ""][next(4)]);
  const items: PaletteItem[] = Array.from({ length: 1_500 }, (_, index): PaletteItem => {
    const path = [...Array.from({ length: next(4) }, name), name() + [".md", ".MD", ""][next(3)]].join("/");
    if (next(5) === 0) return { id: path, label: path, kind: "folder" };
    if (next(5) === 0) return { id: `command-${index}`, label: name(), kind: "command" };
    return noteItem(path, next(4) === 0 ? { texts: { [path]: `# ${name()}\n` } } : {});
  });

  test.each([
    "s", "con", "context", "engine context", "run 10", "cafe", "Café", "é", "i", "İ", "σας", "q3", "dt32", "deut 32",
    "a b", "sidx", "-", "mail/", "x.y", ".md", "cntxt", "README", "context-engine", "engine  mail", "2026 12", "e s", "zzz",
  ])("%s", (query) => {
    for (const limit of [1, 50, 5_000]) {
      expect(rank(query, items, limit).map((match) => [match.item.id, match.score])).toEqual(inFull(query, items, limit));
    }
  });
});

describe("a large workspace", () => {
  const next = numbers(11);
  const words = "context engine mail status handover recheck finance team area gateway search index memory daily report worker".split(" ");
  const word = () => words[next(words.length)];
  const items = Array.from({ length: 30_000 }, (_, index) =>
    noteItem(`bots/someone/${word()}/mail/2026-12-24-run-${index}-${word()}-${word()}-${word()}-3fbd3e53-0ab6.md`),
  );

  test("a letter costs a fraction of scoring every name", () => {
    const took = (run: () => unknown) => {
      const start = performance.now();
      run();
      return performance.now() - start;
    };
    const names: PreparedNames = new WeakMap();
    rank("s", items, undefined, names);
    const query = "search index";
    const full = took(() => inFull(query, items, 50));
    const quick = Math.min(...[0, 1, 2].map(() => took(() => rank(query, items, undefined, names))));
    // About a tenth; a third leaves room for a busy machine.
    expect(quick).toBeLessThan(full / 3);
  });
});

describe("a folder that changes while search is open", () => {
  const file = (path: string): FileEntry => ({
    kind: "file", path, name: path.slice(path.lastIndexOf("/") + 1),
    visibility: "team", inherited: "team", exception: false, readOnly: false,
  });
  const listing = (path: string, ...names: string[]): FolderListing => ({
    path, folderDefault: "team", entries: names.map((name) => file(`${path}/${name}`)), truncated: false, manifestUsable: true,
  });

  test("remakes its own rows, keeps the others', and drops a note that left", () => {
    const quiet = listing("areas", "rent.md");
    const rows: ListingRows = new WeakMap();
    const before = itemsFromListings({ areas: quiet, bots: listing("bots", "old.md") }, {}, rows);
    const after = itemsFromListings({ areas: quiet, bots: listing("bots", "new.md") }, {}, rows);
    expect(after.map((item) => item.id)).toEqual(["areas/rent.md", "bots/new.md"]);
    expect(after[0]).toBe(before[0]);
  });
});
