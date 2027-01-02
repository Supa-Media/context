import { rankCleanChildren, type CleanPathIndex } from "@context/shared/src/cleanUrls.cjs";

/**
 * A workspace's clean addresses, worked out one folder at a time.
 *
 * The same answers as `buildCleanPathIndex`, which names every note at once.
 * In a workspace of thirty thousand notes that took a second on a fast machine
 * and several on a phone, and it ran again at every change to the file list:
 * the app answered no tap meanwhile. A note's address depends only on the names
 * beside it and beside each folder above it, so those are all this reads, and
 * a folder no name changed in keeps what was worked out before.
 */

interface Entries {
  entries: readonly { kind: string; path: string }[];
}
export type AddressListings = Readonly<Record<string, Entries | undefined>>;

interface Child {
  name: string;
  isFolder: boolean;
}

/** One folder's names and addresses, both ways. */
interface Level {
  clean: ReadonlyMap<string, string>;
  stored: ReadonlyMap<string, Child>;
}

const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const join = (folder: string, name: string) => (folder === "" ? name : `${folder}/${name}`);

/** Where `value` is, or would go, in a list in plain `<` order. */
export function placeIn(sorted: readonly string[], value: string): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (sorted[middle]! < value) low = middle + 1;
    else high = middle;
  }
  return low;
}

function inOrder(paths: readonly string[]): readonly string[] {
  for (let at = 1; at < paths.length; at += 1) if (paths[at]! < paths[at - 1]!) return [...paths].sort();
  return paths;
}

/** What a listing names, by the folder each row is in. That is its own folder, but for a list gathered from several. */
const named = new WeakMap<Entries, ReadonlyMap<string, readonly Child[]>>();

function namesIn(listing: Entries): ReadonlyMap<string, readonly Child[]> {
  const known = named.get(listing);
  if (known !== undefined) return known;
  const names = new Map<string, Child[]>();
  for (const { path, kind } of listing.entries) {
    if (path === "") continue;
    const parent = parentOf(path);
    const child = { name: nameOf(path), isFolder: kind === "folder" };
    const beside = names.get(parent);
    if (beside === undefined) names.set(parent, [child]);
    else beside.push(child);
  }
  named.set(listing, names);
  return names;
}

export class FolderAddresses implements CleanPathIndex {
  readonly #paths: readonly string[];
  /** By folder, what the listings name in it. */
  readonly #listed = new Map<string, (readonly Child[])[]>();
  /** Folders known only because something is listed in them, by the folder above. */
  readonly #implied = new Map<string, Set<string>>();
  readonly #levels = new Map<string, Level>();
  /** Addresses that were a note's before its name changed, and the note's path then. */
  readonly #former: ReadonlyMap<string, string>;

  constructor(listings: AddressListings, paths: readonly string[], before: FolderAddresses | null = null) {
    this.#paths = inOrder(paths);
    for (const listing of Object.values(listings)) {
      if (listing === undefined) continue;
      for (const [folder, children] of namesIn(listing)) {
        const beside = this.#listed.get(folder);
        if (beside === undefined) this.#listed.set(folder, [children]);
        else beside.push(children);
        for (let at = folder; at !== ""; at = parentOf(at)) {
          const above = parentOf(at);
          const inside = this.#implied.get(above);
          if (inside?.has(at)) break;
          if (inside === undefined) this.#implied.set(above, new Set([at]));
          else inside.add(at);
        }
      }
    }
    this.#former = before === null ? new Map() : this.#follow(before);
  }

  readonly toClean = lookup((path) => this.#cleanOf(path));
  readonly toStored = lookup((clean) => this.#storedOf(clean));

  /** Keep every folder whose names are as they were, and the address of each name that is gone. */
  #follow(before: FolderAddresses): ReadonlyMap<string, string> {
    const { changed, gone } = this.#changesFrom(before);
    const former = new Map(before.#former);
    for (const path of gone) {
      const clean = before.#cleanOf(path);
      if (clean !== undefined) former.set(clean, path);
    }
    for (const [folder, level] of before.#levels) if (!changed.has(folder)) this.#levels.set(folder, level);
    for (const [folder, level] of before.#levels) {
      const above = before.#cleanOf(folder);
      // Another name beside a folder above can move this one's address though nothing in it changed.
      if (above === undefined || (!changed.has(folder) && this.#cleanOf(folder) === above)) continue;
      for (const [clean, child] of level.stored) former.set(join(above, clean), join(folder, child.name));
    }
    return former;
  }

  /** The folders whose names differ from `before`'s, and the paths it had that are gone. */
  #changesFrom(before: FolderAddresses): { changed: Set<string>; gone: string[] } {
    const changed = new Set<string>();
    const gone: string[] = [];
    // A note can be the first or the last thing in a folder, which then comes or goes above it too.
    const touch = (path: string) => {
      for (let at = parentOf(path); ; at = parentOf(at)) {
        changed.add(at);
        if (at === "") return;
      }
    };
    const was = before.#paths;
    const now = this.#paths;
    if (was !== now) {
      for (let a = 0, b = 0; a < was.length || b < now.length; ) {
        const old = was[a];
        const next = now[b];
        if (old === next) {
          a += 1;
          b += 1;
        } else if (next === undefined || (old !== undefined && old < next)) {
          touch(old!);
          gone.push(old!);
          a += 1;
        } else {
          touch(next);
          b += 1;
        }
      }
    }
    for (const folder of new Set([...before.#listed.keys(), ...this.#listed.keys()])) {
      const old = before.#listed.get(folder);
      const next = this.#listed.get(folder);
      if (old !== undefined && next !== undefined && old.length === next.length && old.every((list, at) => list === next[at])) continue;
      const names = new Set((next ?? []).flat().map(keyOf));
      const had = new Set((old ?? []).flat().map(keyOf));
      if (names.size === had.size && [...had].every((key) => names.has(key))) continue;
      touch(join(folder, "x"));
      for (const child of (old ?? []).flat()) if (!names.has(keyOf(child))) gone.push(join(folder, child.name));
    }
    return { changed, gone };
  }

  #level(folder: string): Level {
    const known = this.#levels.get(folder);
    if (known !== undefined) return known;
    const folders = new Set<string>();
    const notes = new Set<string>();
    for (const list of this.#listed.get(folder) ?? []) for (const child of list) (child.isFolder ? folders : notes).add(child.name);
    for (const path of this.#implied.get(folder) ?? []) folders.add(nameOf(path));
    const prefix = folder === "" ? "" : `${folder}/`;
    for (let at = placeIn(this.#paths, prefix); at < this.#paths.length; ) {
      const path = this.#paths[at]!;
      if (!path.startsWith(prefix)) break;
      const slash = path.indexOf("/", prefix.length);
      if (slash < 0) {
        if (path.length > prefix.length) notes.add(path.slice(prefix.length));
        at += 1;
        continue;
      }
      folders.add(path.slice(prefix.length, slash));
      // "0" is what follows "/": straight past everything in that folder.
      at = placeIn(this.#paths, `${path.slice(0, slash)}0`);
    }
    const children: Child[] = [...folders].map((name) => ({ name, isFolder: true }));
    // A path listed as a note and implied as a folder is a folder.
    for (const name of notes) if (!folders.has(name)) children.push({ name, isFolder: false });
    const clean = new Map<string, string>();
    const stored = new Map<string, Child>();
    for (const child of rankCleanChildren(folder, children)) {
      clean.set(child.name, child.clean);
      stored.set(child.clean, { name: child.name, isFolder: child.isFolder });
    }
    const level = { clean, stored };
    this.#levels.set(folder, level);
    return level;
  }

  #cleanOf(path: string): string | undefined {
    if (path === "") return "";
    const folder = parentOf(path);
    const above = this.#cleanOf(folder);
    if (above === undefined) return undefined;
    const clean = this.#level(folder).clean.get(nameOf(path));
    return clean === undefined ? undefined : join(above, clean);
  }

  #storedOf(clean: string): string | undefined {
    return this.#listedAt(clean) ?? this.#former.get(clean);
  }

  #listedAt(clean: string): string | undefined {
    if (clean === "") return "";
    const folder = this.#listedAt(parentOf(clean));
    const child = folder === undefined ? undefined : this.#level(folder).stored.get(nameOf(clean));
    return child === undefined ? undefined : join(folder!, child.name);
  }
}

const keyOf = (child: Child) => `${child.isFolder ? "/" : ""}${child.name}`;

/** The workspace itself has no address of its own here, whichever way it is asked. */
function lookup(of: (path: string) => string | undefined): CleanPathIndex["toClean"] {
  const get = (path: string) => (path === "" ? undefined : of(path));
  return { get, has: (path) => get(path) !== undefined };
}
