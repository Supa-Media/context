import { describe, expect, jest, test } from "@jest/globals";
import { buildCleanPathIndex } from "@context/shared/src/cleanUrls.cjs";
import { nextLinkPaths } from "../features/console/files/linkPaths";
import { mergeLinkPaths } from "../features/console/files/paths";
import { FolderAddresses, type AddressListings } from "../features/urls/folderAddresses";

/** The same numbers every run. */
function dice(seed: number) {
  let at = seed;
  return (below: number) => {
    at = (at * 1103515245 + 12345) & 0x7fffffff;
    return Math.floor((at / 0x80000000) * below);
  };
}
// Names that clash once cleaned, sort on both sides of "/", or have no clean form.
const NAMES = ["a b", "a-b", "A B", "a&b", "a", "a.b", "a0", "Zoë", "zoe", "日本", "settings", "%zz", "a!", ".hidden", "b"];

function tree(roll: (below: number) => number, notes: number) {
  const folders = [""];
  const listings: Record<string, { entries: { kind: string; path: string }[] }> = { "": { entries: [] } };
  const add = (kind: string, folder: string, name: string) => {
    const path = folder === "" ? name : `${folder}/${name}`;
    if (!listings[folder]!.entries.some((entry) => entry.path === path)) listings[folder]!.entries.push({ kind, path });
    return path;
  };
  for (let n = 0; n < 8; n += 1) {
    const path = add("folder", folders[roll(folders.length)]!, NAMES[roll(NAMES.length)]!);
    if (listings[path] === undefined) {
      listings[path] = { entries: [] };
      folders.push(path);
    }
  }
  for (let n = 0; n < notes; n += 1) add("file", folders[roll(folders.length)]!, `${NAMES[roll(NAMES.length)]}${roll(4) === 0 ? ".png" : ".md"}`);
  return listings;
}

/** The index that names everything at once, which this has to agree with. */
function whole(listings: AddressListings, paths: readonly string[]) {
  return buildCleanPathIndex([
    ...Object.values(listings).flatMap((listing) => listing?.entries ?? []),
    ...paths.map((path) => ({ path, kind: "file" })),
  ]);
}

describe("addresses worked out one folder at a time", () => {
  test("are the addresses the whole index gives, through changes to the list", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const roll = dice(seed);
      let index: FolderAddresses | null = null;
      const old = new Map<string, string>();
      // Every second run asks at the end only, so a change also lands on folders nothing was worked out for.
      const always = seed % 2 === 0;
      for (let step = 0; step < 4; step += 1) {
        // Step 2 is step 0's notes again with a few more; the others are another workspace's worth of changes.
        const listings = tree(dice(seed * 10 + (step % 2)), 12 + step);
        // Some folders are not open, and the index of every note still has theirs.
        const paths = mergeLinkPaths(listings, null);
        for (const folder of Object.keys(listings)) if (folder !== "" && roll(3) === 0) delete listings[folder];
        const all = whole(listings, paths);
        index = new FolderAddresses(listings, paths, index);
        if (always || step === 3) {
          for (const [path, clean] of all.toClean) expect([path, index.toClean.get(path)]).toEqual([path, clean]);
          for (const [clean, path] of all.toStored) expect([clean, index.toStored.get(clean)]).toEqual([clean, path]);
        }
        if (!always) continue;
        // An address in use a moment ago is read as the note it was, until something else has it.
        for (const [clean, path] of old) if (!all.toStored.has(clean)) expect([clean, index.toStored.get(clean)]).toEqual([clean, path]);
        for (const [clean, path] of all.toStored) old.set(clean, path);
      }
    }
  });

  test("a note renamed before anything asked for its address is still found at the old one", () => {
    const before = new FolderAddresses({}, ["Work/First name.md"]);
    const after = new FolderAddresses({}, ["Work/Second name.md"], before);
    expect(after.toStored.get("work/first-name.md")).toBe("Work/First name.md");
    expect(after.toClean.has("Work/First name.md")).toBe(false);
  });

  test("an open note is found at its address when a folder above it loses that name", () => {
    const before = new FolderAddresses({}, ["A B/x.md"]);
    expect(before.toStored.get("a-b/x.md")).toBe("A B/x.md");
    const after = new FolderAddresses({}, ["A B/x.md", "a-b/y.md"], before);
    expect(after.toClean.get("A B/x.md")).toBe("a-b-2/x.md");
    expect(after.toStored.get("a-b/x.md")).toBe("A B/x.md");
  });

  test("a path nobody has is no address, nor is the workspace itself", () => {
    const index = new FolderAddresses({ "": { entries: [{ kind: "folder", path: "Work" }] } }, ["Work/A b.md"]);
    expect(index.toClean.get("Work/A b.md")).toBe("work/a-b.md");
    expect(index.toClean.get("Work/other.md")).toBeUndefined();
    expect(index.toClean.get("Gone/other.md")).toBeUndefined();
    expect(index.toClean.has("")).toBe(false);
    expect(index.toStored.has("")).toBe(false);
  });

  test("one note in a large workspace reads the folders above it and no others", () => {
    const paths: string[] = [];
    for (let folder = 0; folder < 200; folder += 1) for (let note = 0; note < 50; note += 1) paths.push(`F${folder}/Note ${note}.md`);
    const open = (updatedAt: number) => ({ F9: { entries: [{ kind: "file", path: "F9/Note 1.md", updatedAt }] } });
    let asked = 0;
    const replace = jest.spyOn(String.prototype, "toLowerCase").mockImplementation(function (this: string) {
      asked += 1;
      return this.replace(/[A-Z]/g, (letter) => String.fromCharCode(letter.charCodeAt(0) + 32));
    });
    const index = new FolderAddresses(open(1), paths);
    expect(index.toClean.get("F7/Note 3.md")).toBe("f7/note-3.md");
    expect(asked).toBeLessThanOrEqual(250);
    // A note saved elsewhere changes no name, and nothing is worked out again.
    asked = 0;
    const next = new FolderAddresses(open(2), paths, index);
    expect(next.toClean.get("F7/Note 3.md")).toBe("f7/note-3.md");
    replace.mockRestore();
    expect(asked).toBe(0);
  });
});

describe("link targets kept between changes", () => {
  test("are what sorting everything gives, and the same array when no name changed", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const roll = dice(seed);
      let listings: AddressListings = tree(roll, 20);
      const indexed = roll(2) === 0 ? null : mergeLinkPaths(tree(dice(seed + 1), 10), null);
      let kept = nextLinkPaths(null, listings, indexed);
      for (let step = 0; step < 5; step += 1) {
        const folders = Object.keys(listings);
        const folder = folders[roll(folders.length)]!;
        const entries = [...listings[folder]!.entries];
        const how = roll(4);
        if (how === 0) entries.splice(roll(entries.length + 1), 1);
        if (how === 1) entries.push({ kind: "file", path: `${folder === "" ? "" : `${folder}/`}new ${step}.md` });
        listings = { ...listings, [folder]: how === 2 ? undefined : { entries } };
        if (how === 2) listings = Object.fromEntries(Object.entries(listings).filter(([, listing]) => listing !== undefined));
        const next = nextLinkPaths(kept, listings, indexed);
        expect(next.paths).toEqual(mergeLinkPaths(listings, indexed));
        if (how === 3) expect(next.paths).toBe(kept.paths);
        kept = next;
        if (!("" in listings)) listings = { ...listings, "": { entries: [] } };
        kept = nextLinkPaths(kept, listings, indexed);
      }
    }
  });
});
