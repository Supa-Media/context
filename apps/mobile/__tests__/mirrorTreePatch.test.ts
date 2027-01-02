import { expect, jest, test } from "@jest/globals";
import type { MirrorEntry, MirrorIndex } from "../features/offline/mirrorIndex";
import { treeFollows, treeOf } from "../features/offline/mirrorTree";
import * as roles from "@context/shared/src/folderRoles.cjs";

/** The same numbers every run. */
function dice(seed: number) {
  let at = seed;
  return (below: number) => {
    at = (at * 1103515245 + 12345) & 0x7fffffff;
    return Math.floor((at / 0x80000000) * below);
  };
}
const FOLDERS = ["", "a", "a/b", "a/b/c", "d", "d/e", "f"];
const entry = (path: string, inherited: "team" | "private", updatedAt: number): MirrorEntry => ({
  path, etag: `${updatedAt}`, visibility: inherited, inherited, exception: false, readOnly: false, body: true, syncedAt: 1, updatedAt,
});
const index = (entries: MirrorIndex["entries"], folders: MirrorIndex["folders"]): MirrorIndex => ({ v: 1, entries, folders });

test("a tree with only the changed folders drawn again is the tree drawn whole", () => {
  for (let seed = 1; seed <= 400; seed += 1) {
    const roll = dice(seed);
    // Some indexes name every folder, some a few, some none; one folder in some has notes that disagree.
    const named = new Map(FOLDERS.filter(() => roll(3) < seed % 4).map((folder) => [folder, "team" as const]));
    const rule = (folder: string) => (roll(12) === 0 ? "private" : folder.startsWith("d") ? "private" : "team");
    let entries = new Map<string, MirrorEntry>();
    for (let n = 0; n < 15; n += 1) {
      const folder = FOLDERS[roll(FOLDERS.length)]!;
      const path = `${folder === "" ? "" : `${folder}/`}note ${n}.md`;
      entries.set(path, entry(path, rule(folder), n));
    }
    treeOf(index(entries, named));
    for (let step = 0; step < 6; step += 1) {
      const next = new Map(entries);
      const paths: string[] = [];
      for (let n = roll(3); n >= 0; n -= 1) {
        const old = [...next.keys()][roll(next.size)];
        const folder = FOLDERS[roll(FOLDERS.length)]!;
        const path = roll(3) === 0 || old === undefined ? `${folder === "" ? "" : `${folder}/`}new ${step}-${n}.md` : old;
        if (path === old && roll(2) === 0) next.delete(path);
        else next.set(path, entry(path, rule(path.slice(0, Math.max(0, path.lastIndexOf("/")))), 100 + step));
        paths.push(path);
      }
      treeFollows(entries, next, paths);
      entries = next;
      // Sometimes two saves land before anything is drawn.
      if (roll(3) === 0) continue;
      const whole = treeOf(index(new Map(entries), named));
      const patched = treeOf(index(entries, named));
      expect(Object.fromEntries(patched)).toEqual(Object.fromEntries(whole));
    }
  }
});

test("a saved note sorts its own folder and leaves every other listing as it was", () => {
  const entries = new Map<string, MirrorEntry>();
  for (let folder = 0; folder < 100; folder += 1) for (let note = 0; note < 20; note += 1) {
    const path = `F${folder}/Note ${note}.md`;
    entries.set(path, entry(path, "team", note));
  }
  const folders = new Map([...Array(100).keys()].map((n) => [`F${n}`, "team" as const]));
  const before = treeOf(index(entries, folders));
  const next = new Map(entries).set("F7/Note 3.md", entry("F7/Note 3.md", "team", 99));
  treeFollows(entries, next, ["F7/Note 3.md"]);
  const sorted = new Set<string>();
  const compare = jest.spyOn(roles, "compareListingEntries");
  // Reading the rows of any other folder would be a walk of the whole list.
  const walked = jest.spyOn(next, "values").mockImplementation(() => [next.get("F0/Note 0.md")!][Symbol.iterator]() as never);
  const after = treeOf(index(next, folders));
  for (const [folder] of compare.mock.calls) sorted.add(folder as string);
  compare.mockRestore();
  walked.mockRestore();
  expect([...sorted].filter((folder) => folder !== "F7")).toEqual([]);
  expect(after.get("F7")!.entries.find((row) => row.path === "F7/Note 3.md")!.updatedAt).toBe(99);
  for (const [folder, listing] of after) if (folder !== "F7") expect(listing).toBe(before.get(folder));
  expect(after.size).toBe(before.size);
});

test("an empty folder named before the folder above it is still listed there", () => {
  const tree = treeOf(index(new Map(), new Map([["a/b/c", "team"], ["a/b", "team"], ["a", "team"]])));
  expect(tree.get("")!.entries.map((row) => row.path)).toEqual(["a"]);
  expect(tree.get("a")!.entries.map((row) => row.path)).toEqual(["a/b"]);
});

test("two names the order cannot tell apart keep their places when one is saved", () => {
  const names = ["caf\u00e9.md", "cafe\u0301.md"];
  for (const saved of names) {
    const entries = new Map(names.map((path) => [path, entry(path, "team", 1)]));
    treeOf(index(entries, new Map()));
    const next = new Map(entries).set(saved, entry(saved, "team", 2));
    treeFollows(entries, next, [saved]);
    expect(treeOf(index(next, new Map())).get("")!.entries.map((row) => row.path)).toEqual(names);
  }
});
