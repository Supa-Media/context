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
  /** Every path written or taken away since it was drawn, where that is all that changed. */
  since?: ReadonlySet<string>;
}

/** By an index's rows, which are one object for as long as no row changes. */
const drawn = new WeakMap<MirrorIndex["entries"], Drawn>();
const rows = new WeakMap<MirrorEntry, FileEntry>();

/**
 * `after` replaced `before`: what was drawn from the one is what the other's tree starts from.
 * `paths` are the rows that differ between them.
 */
export function treeFollows(before: MirrorIndex["entries"], after: MirrorIndex["entries"], paths: Iterable<string>): void {
  const last = drawn.get(before);
  if (last === undefined || before === after) return;
  // Without `since`, `before` has to be the very rows it was drawn from for `paths` to be all that changed.
  drawn.set(after, { ...last, since: new Set([...(last.since ?? []), ...paths]) });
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
  const tree = during("tree", () =>
    (before === undefined || before.folders !== index.folders || before.manifestUsable !== manifestUsable ? null : patch(index, before)) ??
    build(index, manifestUsable, before?.tree),
  );
  drawn.set(index.entries, { of: index.entries, folders: index.folders, manifestUsable, tree });
  return tree;
}

/** A change to more than this share of the notes is drawn whole. */
const PATCHED_SHARE = 0.1;

/**
 * The last tree with only the changed folders drawn again, or `null` when
 * that could differ from drawing it whole.
 *
 * A sync saves a few notes at a time, and drawing thirty thousand rows for each
 * of them held the phone long enough to lose a tap. What a folder's row says
 * can come from a note anywhere beneath it (`badge` below), so this answers only
 * where every folder above the change says it for itself: the index names it,
 * or a note directly in it stays and agrees with the others there.
 */
function patch(index: MirrorIndex, before: Drawn): Map<string, FolderListing> | null {
  const { since, tree } = before;
  if (since === undefined || since.size > Math.max(20, index.entries.size * PATCHED_SHARE)) return null;
  const changed = new Map<string, Set<string>>();
  for (const path of since) {
    const folder = parentOf(path);
    const beside = changed.get(folder);
    if (beside === undefined) changed.set(folder, new Set([path]));
    else beside.add(path);
  }
  const redrawn = new Map<string, FileEntry[]>();
  for (const [folder, paths] of changed) {
    const known = tree.get(folder);
    if (known === undefined) return null;
    const left = new Set(paths);
    const entries: FileEntry[] = [];
    for (const row of unsorted.get(known) ?? known.entries) {
      if (row.kind === "folder" || !paths.has(row.path)) {
        entries.push(row);
        continue;
      }
      left.delete(row.path);
      const entry = index.entries.get(row.path);
      if (entry !== undefined) entries.push(rowOf(entry));
    }
    for (const path of left) {
      const entry = index.entries.get(path);
      if (entry !== undefined) entries.push(rowOf(entry));
    }
    redrawn.set(folder, entries);
  }
  const steady = new Map<string, boolean>();
  /** Does this folder's row say the same, whichever notes came and went beneath it? */
  const saysItself = (folder: string): boolean => {
    let answer = steady.get(folder);
    if (answer === undefined) {
      const known = tree.get(folder);
      answer = index.folders.has(folder) || (known !== undefined && agrees(known.entries, known.folderDefault) && agrees(redrawn.get(folder) ?? known.entries, known.folderDefault));
      // The top usually has no note of its own, and then says what the first note anywhere does.
      if (!answer && folder === "" && known !== undefined && ![...known.entries, ...(redrawn.get("") ?? [])].some((row) => row.kind === "file")) {
        answer = index.entries.values().next().value?.inherited === known.folderDefault;
      }
      steady.set(folder, answer);
    }
    return answer;
  };
  for (const folder of changed.keys()) {
    for (let at = folder; ; at = parentOf(at)) {
      if (!saysItself(at)) return null;
      if (at === "") break;
    }
  }
  const next = new Map(tree);
  for (const [folder, entries] of redrawn) {
    const known = tree.get(folder)!;
    if (!sameRows(unsorted.get(known), entries)) next.set(folder, listingFrom(folder, known.folderDefault, entries, known.manifestUsable, known, changed.get(folder)));
  }
  return next;
}

/** Is a note directly here, and does each say `inherited` is the folder's own rule? */
function agrees(entries: readonly FileEntry[], inherited: Visibility): boolean {
  let notes = 0;
  for (const row of entries) {
    if (row.kind === "folder") continue;
    if (row.inherited !== inherited) return false;
    notes += 1;
  }
  return notes > 0;
}

/** The rows already in order, with the changed ones taken out and put back where they go now. */
function placed(folder: string, before: readonly FileEntry[], entries: readonly FileEntry[], changed: ReadonlySet<string>): FileEntry[] {
  const isChanged = (row: FileEntry) => row.kind !== "folder" && changed.has(row.path);
  const sorted = before.filter((row) => !isChanged(row));
  for (const row of entries) {
    if (!isChanged(row)) continue;
    let low = 0;
    let high = sorted.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const order = compareListingEntries(folder, sorted[middle]!, row);
      // Two names it cannot tell apart stay in the order the index has them, which only sorting them all knows.
      if (order === 0) return [...entries].sort((a, b) => compareListingEntries(folder, a, b));
      if (order < 0) low = middle + 1;
      else high = middle;
    }
    sorted.splice(low, 0, row);
  }
  return sorted;
}

/** The server's order (`compareListingEntries`), so a tree does not reorder itself when the signal drops. */
function listingFrom(folder: string, folderDefault: Visibility, entries: FileEntry[], manifestUsable: boolean, known: FolderListing | undefined, changed?: ReadonlySet<string>): FolderListing {
  const listing: FolderListing = {
    path: folder,
    folderDefault,
    entries: changed === undefined || known === undefined ? [...entries].sort((a, b) => compareListingEntries(folder, a, b)) : placed(folder, known.entries, entries, changed),
    truncated: false,
    manifestUsable,
  };
  const shown = known !== undefined && sameListing(known, listing) ? known : listing;
  unsorted.set(shown, entries);
  return shown;
}

/** The listings of `folders` alone, from an index holding their own notes and one for each other folder beneath. */
export function treeOfFolders(index: MirrorIndex, folders: ReadonlySet<string>): Map<string, FolderListing> {
  return during("tree", () => build(index, index.manifestUsable ?? true, undefined, folders));
}

function build(index: MirrorIndex, manifestUsable: boolean, before: ReadonlyMap<string, FolderListing> | undefined, only?: ReadonlySet<string>): Map<string, FolderListing> {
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
      const badged = deeper.has(at);
      if (inherited !== null && !badged) deeper.set(at, inherited);
      if (!children.has(at)) children.set(at, new Set());
      if (at === "") return;
      const parent = parentOf(at);
      if (!children.has(parent)) children.set(parent, new Set());
      const beside = children.get(parent)!;
      // Linked to the folder above, not only known: one named before the folder above it was made without that.
      if (beside.has(at) && (inherited === null || badged)) return;
      beside.add(at);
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
    if (only !== undefined && !only.has(folder)) continue;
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
    tree.set(folder, listingFrom(folder, badge(folder), entries, manifestUsable, known));
  }
  return tree;
}
