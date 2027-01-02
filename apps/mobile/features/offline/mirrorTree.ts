import { during } from "../observability/timing/stalls";
import { compareListingEntries } from "@context/shared/src/folderRoles.cjs";
import type { MirrorEntry, MirrorIndex } from "./mirrorIndex";
import type { FileEntry, FolderListing, Visibility } from "../console/files/types";

/** The file tree an index describes, and what it keeps from the last one. */

interface Drawn {
  /** The rows it was drawn from: other rows, and it is only what to start from. */
  of: MirrorIndex["entries"];
  folders: MirrorIndex["folders"];
  manifestUsable: boolean;
  tree: Map<string, FolderListing>;
}

/** By an index's rows, which are one object for as long as no row changes. */
const drawn = new WeakMap<MirrorIndex["entries"], Drawn>();
const rows = new WeakMap<MirrorEntry, FileEntry>();

/** `after` replaced `before`: what was drawn from the one is what the other's tree starts from. */
export function treeFollows(before: MirrorIndex["entries"], after: MirrorIndex["entries"]): void {
  const last = drawn.get(before);
  if (last !== undefined && before !== after) drawn.set(after, last);
}

/** A listing's rows before they were sorted, to see that the next tree has the same ones without sorting them. */
const unsorted = new WeakMap<FolderListing, FileEntry[]>();

function rowOf(entry: MirrorEntry): FileEntry {
  const known = rows.get(entry);
  if (known !== undefined) return known;
  const row: FileEntry = {
    kind: "file",
    path: entry.path,
    name: baseName(entry.path),
    visibility: entry.visibility,
    inherited: entry.inherited,
    exception: entry.exception,
    readOnly: entry.readOnly,
    ...(entry.size !== undefined ? { size: entry.size } : {}),
    ...(entry.updatedAt !== undefined ? { updatedAt: entry.updatedAt } : {}),
  };
  rows.set(entry, row);
  return row;
}

function sameRows(a: readonly FileEntry[] | undefined, b: readonly FileEntry[]): boolean {
  return a !== undefined && a.length === b.length && a.every((row, at) => sameRow(row, b[at]!));
}

function sameListing(a: FolderListing, b: FolderListing): boolean {
  return (
    a.folderDefault === b.folderDefault &&
    a.manifestUsable === b.manifestUsable &&
    sameRows(a.entries, b.entries)
  );
}

function sameRow(a: FileEntry, b: FileEntry): boolean {
  if (a === b) return true;
  return (
    a.kind === b.kind &&
    a.path === b.path &&
    a.visibility === b.visibility &&
    a.inherited === b.inherited &&
    a.exception === b.exception &&
    a.readOnly === b.readOnly &&
    a.size === b.size &&
    a.updatedAt === b.updatedAt
  );
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function parentOf(path: string): string {
  const at = path.lastIndexOf("/");
  return at < 0 ? "" : path.slice(0, at);
}

/**
 * Every folder's listing at once — the whole tree the index describes, built
 * in one pass over it.
 *
 * This is what the console draws before, and instead of, asking the bucket
 * for a folder: expanding one reads a map rather than scanning every path or
 * waiting on a request. A folder is in it when a path lives under it or when
 * the index names it on its own (`folders`, which a manifest that lists
 * folders fills exactly, empty ones included). A note the index lists without
 * a body is still a row: the tree is metadata, and whether a note is readable
 * offline is the entry's `body`, never whether it is drawn.
 *
 * A folder nothing changed in is the same object as last time, and so is a note
 * whose row did not change. What is drawn from a tree of thirty thousand rows
 * can then tell one changed note from thirty thousand new ones. **The answer is
 * shared: never change it.**
 *
 * Folder badges follow the rungs `badge` below spells out, computed in the same pass.
 */
export function treeOf(index: MirrorIndex): Map<string, FolderListing> {
  const manifestUsable = index.manifestUsable ?? true;
  const before = drawn.get(index.entries);
  if (before !== undefined && before.of === index.entries && before.folders === index.folders && before.manifestUsable === manifestUsable) {
    return before.tree;
  }
  const tree = during("tree", () => build(index, manifestUsable, before?.tree));
  drawn.set(index.entries, { of: index.entries, folders: index.folders, manifestUsable, tree });
  return tree;
}

function build(index: MirrorIndex, manifestUsable: boolean, before: ReadonlyMap<string, FolderListing> | undefined): Map<string, FolderListing> {
  const files = new Map<string, FileEntry[]>();
  const children = new Map<string, Set<string>>([["", new Set()]]);
  const direct = new Map<string, Visibility>();
  const deeper = new Map<string, Visibility>();

  /**
   * Make `folder` and every ancestor a row of its parent, carrying the first
   * badge seen beneath each. Stops at the first ancestor that is already
   * placed and already has a badge (or needs none): its own ancestors were
   * placed, and badged, by the walk that placed it.
   */
  const place = (folder: string, inherited: Visibility | null) => {
    let at = folder;
    for (;;) {
      const known = children.has(at);
      const badged = deeper.has(at);
      if (inherited !== null && !badged) deeper.set(at, inherited);
      if (!known) children.set(at, new Set());
      if (at === "" || (known && (inherited === null || badged))) return;
      const parent = parentOf(at);
      if (!children.has(parent)) children.set(parent, new Set());
      children.get(parent)!.add(at);
      at = parent;
    }
  };

  for (const entry of index.entries.values()) {
    const parent = parentOf(entry.path);
    const row = rowOf(entry);
    const list = files.get(parent);
    if (list === undefined) files.set(parent, [row]);
    else list.push(row);
    if (!direct.has(parent)) direct.set(parent, entry.inherited);
    place(parent, entry.inherited);
  }
  for (const folder of index.folders.keys()) place(folder, null);

  /*
    A folder row's visibility with no listing to say it.

    The rule that decides it (`visibilityOf` — the longest matching folder rule
    in `privacy.md`) is not on the device, and `privacy.md` itself reaches only
    an owner. Three rungs, in order of how much they can be trusted:

     1. what the last online listing said about this folder — exact, as of then;
     2. a note directly inside it: a note's `inherited` *is* its folder's rule,
        because a rule is a folder prefix and the longest prefix covering a
        direct child is the folder's own;
     3. any note beneath it — a deeper folder may have its own rule, so this is
        a guess — and then `private`, the default with no rule at all.

    It is a badge. Nothing is decided by it: every note carries its own fields,
    and what the device holds was filtered by the server before it arrived.
  */
  const badge = (folder: string): Visibility =>
    index.folders.get(folder) ?? direct.get(folder) ?? deeper.get(folder) ?? "private";
  const tree = new Map<string, FolderListing>();
  for (const [folder, subfolders] of children) {
    const rows: FileEntry[] = [...subfolders].map((path) => {
      const visibility = badge(path);
      return {
        kind: "folder",
        path,
        name: baseName(path),
        visibility,
        inherited: visibility,
        exception: false,
        readOnly: false,
      };
    });
    const entries = [...rows, ...(files.get(folder) ?? [])];
    const known = before?.get(folder);
    if (known !== undefined && known.folderDefault === badge(folder) && known.manifestUsable === manifestUsable && sameRows(unsorted.get(known), entries)) {
      tree.set(folder, known);
      continue;
    }
    // The server's order (`compareListingEntries`), so a tree does not
    // reorder itself when the signal drops.
    const listing: FolderListing = {
      path: folder,
      folderDefault: badge(folder),
      entries: [...entries].sort((a, b) => compareListingEntries(folder, a, b)),
      truncated: false,
      manifestUsable,
    };
    const shown = known !== undefined && sameListing(known, listing) ? known : listing;
    unsorted.set(shown, entries);
    tree.set(folder, shown);
  }
  return tree;
}
