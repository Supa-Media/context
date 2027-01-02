/**
 * The pure model behind the palette — one widget, three item sources.
 *
 * The same ranked-list-over-a-query lives in three places in the console:
 *
 *  - the **⌘K command palette** on web, and the search button in the phone's
 *    bottom toolbar, which are the same sheet with different chrome;
 *  - the **⌘O quick switcher**, fuzzy over the note paths that are loaded;
 *  - **"Move to…"**, a filterable folder picker — the list `MovePicker` used
 *    to render whole, which stops being a list you can read at about thirty
 *    folders.
 *
 * They differ only in where the items come from, so the items are a plain
 * array and everything below is a function over it. No React, no react-native,
 * no DOM: the console's Jest suite runs in plain node (see `jest.config.js`),
 * and ranking is exactly the kind of rule that is impossible to check by
 * clicking around and trivial to pin in a test.
 *
 * ## Why the scoring rules are worth this much code
 *
 * This app serves a browser and a phone as equals. On the web this model backs
 * ⌘K and ⌘O; on a phone it backs a full-screen search sheet opened from the
 * bottom toolbar, and that is the harder case. A phone shows about six rows,
 * and nobody scrolls a fuzzy list on a touchscreen — they type another letter
 * or give up. So the bar is not "the right answer is in here somewhere", it is
 * **the first result is usually right**. Every rule below buys a specific case
 * where a naive subsequence match would have put the wrong note on top, and
 * each one is asserted in `__tests__/palette.test.ts`.
 *
 * ## This is not an index, and must never become one
 *
 * `CLAUDE.md`, non-negotiable 3: plain files stay canonical, and search
 * indexes and caches are **disposable derivatives, rebuildable from the files,
 * never the only copy of anything**. Nothing here caches across calls, holds
 * module-level mutable state, or persists anything — every function takes the
 * listings the browser has already loaded and returns a fresh array.
 *
 * "Memoize the index" in this module is the wrong shape twice over: it would
 * make it a store of note names that outlives the request that loaded them (in
 * a process that can hold more than one workspace's data over its life), and
 * it would rank notes that are no longer there. What an open palette may hold
 * is its own: the folded names of the items it was handed (`PreparedNames`) and
 * the rows of the listings it read (`ListingRows`). Both are weak maps the
 * palette owns and drops when it closes, keyed by the items and listings
 * themselves, so neither can answer with a note that has gone. The ranking is
 * `paletteRank.ts`.
 */

import { noteHeading } from "./frontmatter";
import { baseName, displayName, displayPath, isPrivacyManifest, parentPath } from "./paths";
import type { FileEntry, FolderListing } from "./types";

export { DEFAULT_LIMIT, fuzzyMatch, rank, STRONG_NAME_SCORE, type Match, type PreparedNames } from "./paletteRank";

/**
 * What a result found by meaning alone says beside it: the note is about what
 * was typed, without using those words (the owner's pick, 2026-10-07).
 */
export const MEANING_ONLY_LABEL = "Same topic, different words";

/** Why a search result matched, as its tag reads (⌘K, Dev2 2026-10-09). */
export const WHY_LABEL: Readonly<Record<"name" | "words" | "meaning", string>> = {
  name: "In the name",
  words: "Has your words",
  meaning: MEANING_ONLY_LABEL,
};

export interface PaletteItem {
  id: string;
  /** What matched — the note's title, the command name, the folder path. */
  label: string;
  /** Dimmer second line: the containing folder, or the command's shortcut. */
  detail?: string;
  /**
   * The words inside the note that matched, when a search of the bodies found
   * it. Drawn after `detail` on the same dim line, and kept apart from it so
   * one row can carry both halves: a note the name filter found *and* the body
   * search found is one row, with the folder of the first and the reason of
   * the second.
   */
  snippet?: string;
  /** Found by what the note is about rather than its words; drawn as `MEANING_ONLY_LABEL`. */
  meaningOnly?: boolean;
  /**
   * The note's name in the tree, when its title says something else: the
   * homepage's `pricing.md` is headed "free, you cheapo", and "pricing" is
   * what people type. Ranked as well as `label`, never drawn.
   */
  name?: string;
  /**
   * The workspace a search result is in, when it came from searching every
   * workspace (`layout/everywhereSearch.ts`). `current` is whether that is the
   * workspace being browsed: a result elsewhere opens that workspace, and is a
   * different row from a same-named path here.
   */
  workspace?: { slug: string; current: boolean; id?: string };
  /** Why a search result matched, drawn as a tag (`WHY_LABEL`). */
  why?: "name" | "words" | "meaning";
  /**
   * The reason in words where `WHY_LABEL` is too coarse: "Has 2 of 3 words"
   * rather than "Has your words" (leadership weekly, 2026-10-17).
   */
  reason?: string;
  /** When the note was last written (ms): a search row's "edited Sep 12". */
  edited?: number;
  /** `filter`: a typed-filter suggestion in ⌘K (`layout/searchFilters.ts`), never a note. */
  kind: "note" | "folder" | "command" | "filter";
}

/**
 * The one identity a row has across the loaded names and a search's answer:
 * a note in the workspace being browsed is its path, whichever half found it;
 * one in another workspace is its path there.
 */
export function paletteKey(item: PaletteItem): string {
  const workspace = item.workspace;
  return workspace !== undefined && !workspace.current
    ? `${item.kind}:@${workspace.slug}:${item.id}`
    : `${item.kind}:${item.id}`;
}

/* -------------------------------------------------------------------------- */
/*                                item sources                                */
/* -------------------------------------------------------------------------- */

/**
 * Folder paths in a stable order, whatever order they loaded in.
 *
 * The console fetches one folder at a time, so `listings`' key order is the
 * order somebody clicked. Sorting here is what makes "input order" — which is
 * what an untyped palette shows — mean something.
 */
function knownFolderPaths(
  listings: Readonly<Record<string, FolderListing | undefined>>,
): string[] {
  return Object.keys(listings).sort();
}

/**
 * What a folder is known to contain — nothing, if its listing has not landed.
 *
 * The `?.` is the whole of "only what is actually loaded". An expanded folder
 * whose fetch is still in flight is a present key with an `undefined` value,
 * and the palette must say less about it rather than more: a row for a note it
 * has not seen would be a row that cannot be opened.
 */
function entriesOf(
  listings: Readonly<Record<string, FolderListing | undefined>>,
  folder: string,
): readonly FileEntry[] {
  return listings[folder]?.entries ?? [];
}

/**
 * Every loaded note and folder as palette items.
 *
 * **Only what is actually loaded.** A folder that is expanded but whose
 * listing has not arrived is `undefined` and contributes nothing — the palette
 * says less rather than inventing rows, the same way the tree draws a loading
 * row instead of an empty one.
 */
export function itemsFromListings(
  listings: Readonly<Record<string, FolderListing | undefined>>,
  naming: NoteNaming = {},
  rows: ListingRows = new WeakMap(),
): PaletteItem[] {
  const items = new Map<string, PaletteItem>();
  for (const folder of knownFolderPaths(listings)) {
    const listing = listings[folder];
    if (listing === undefined) continue;
    let made = rows.get(listing);
    if (made === undefined) {
      made = rowsOf(listing, naming);
      rows.set(listing, made);
    }
    for (const item of made) if (!items.has(item.id)) items.set(item.id, item);
  }
  return [...items.values()];
}

/**
 * The rows each listing made, for one `naming`, so a folder that changes while
 * the palette is open remakes its own rows and not the whole workspace's. Held
 * by whoever draws the palette, for as long as it is open.
 */
export type ListingRows = WeakMap<FolderListing, readonly PaletteItem[]>;

function rowsOf(listing: FolderListing, naming: NoteNaming): PaletteItem[] {
  return listing.entries
    // Generated, read-only, and not a note; the tree does not list it either.
    .filter((entry) => entry.kind === "folder" || !isPrivacyManifest(entry.path))
    .map((entry) =>
      entry.kind === "folder"
        ? { id: entry.path, label: entry.path, kind: "folder" as const }
        : noteItem(entry.path, naming),
    );
}

/**
 * What note rows are called, and what the top of the workspace is called.
 *
 * `texts` is the bodies the browser already holds in memory — the homepage's
 * notes live in the tab — and nothing is fetched to fill it: a note whose body
 * is not here is named by its file, the last rung `noteHeading` stands on.
 * `root` names the folder of a note that has none, because a lone `/` under a
 * title reads as a stray character rather than as a place (the owner's phone
 * screenshots, 2026-09-27).
 */
export interface NoteNaming {
  texts?: Readonly<Record<string, string | undefined>>;
  root?: string;
}

/** The folder line of a note at the top, when nobody named the workspace. */
export const ROOT_DETAIL = "Top level";

/**
 * A note as a row: its title over the folder it is in.
 *
 * The title is `noteHeading`'s — the frontmatter's `title`, else the first
 * heading, else the file name without its sort number and `.md` — so the row
 * reads the way the note does once it is open, not as `01-context.md`. The id
 * stays the path, which is what opens it. The folder is `displayPath`: a
 * reader's line under a reader's title, not a key somebody types.
 */
export function noteItem(path: string, naming: NoteNaming = {}): PaletteItem {
  const text = naming.texts?.[path];
  const folder = parentPath(path);
  const name = displayName(baseName(path));
  const label = text === undefined ? name : noteHeading(text, path);
  return {
    id: path,
    label,
    detail: folder === "" ? (naming.root ?? ROOT_DETAIL) : displayPath(folder),
    ...(label === name ? {} : { name }),
    kind: "note",
  };
}

/**
 * The loaded items, then every other path the device's mirror names.
 *
 * Offline, the listings are whatever had been expanded before the signal went,
 * and nothing more loads — so quick open by name missed every note in a folder
 * nobody had opened, on a phone holding all of them. The console hands in the
 * paths of the mirror's index (`useMirrorPaths`) and this turns them into the
 * rows a listing would have produced: a note by its name over its folder, and
 * each folder above it by its path.
 *
 * `loaded` comes first and wins a tie, because a listing carries what the
 * bucket said and a path from the mirror is a copy of it. Still no memo and
 * no state, for the reason at the top of this file: the paths are read when
 * the palette opens and thrown away when it closes.
 */
export function itemsFromPaths(
  paths: Iterable<string>,
  loaded: readonly PaletteItem[],
  naming: NoteNaming = {},
  /** Folders to list whether or not a path is in them. */
  folders: Iterable<string> = [],
): PaletteItem[] {
  const seen = new Set(loaded.map((item) => item.id));
  const added: PaletteItem[] = [];
  const add = (item: PaletteItem) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    added.push(item);
  };
  for (const path of paths) {
    if (isPrivacyManifest(path)) continue;
    const folder = parentPath(path);
    add(noteItem(path, naming));
    for (let at = folder; at !== ""; at = parentPath(at)) {
      add({ id: at, label: at, kind: "folder" });
    }
  }
  for (const folder of folders) add({ id: folder, label: folder, kind: "folder" });
  return [...loaded, ...added];
}

/** How many recent notes an untyped search lists. A phone shows about this many. */
export const RECENT_LIMIT = 8;

/**
 * What an untyped search lists: the notes somebody was just in, newest first.
 *
 * `paths` is `recentPaths(history)`, which records folders as well, and a
 * search's empty state is a list of notes, so a folder is left out. A path the
 * loaded listings know is drawn as they draw it; one they do not (its folder
 * has not been opened since) is still a note somebody was reading a moment ago
 * and is drawn from its path — only a path with an extension, since a bare
 * name there is a folder the listings never loaded.
 */
export function recentItems(
  paths: readonly string[],
  items: readonly PaletteItem[],
  naming: NoteNaming = {},
  limit: number = RECENT_LIMIT,
): PaletteItem[] {
  const known = new Map(items.map((item) => [item.id, item]));
  const recent: PaletteItem[] = [];
  for (const path of paths) {
    if (recent.length >= limit) break;
    const item = known.get(path);
    if (item !== undefined) {
      if (item.kind === "note") recent.push(item);
      continue;
    }
    if (/\.[^./]+$/.test(baseName(path)) && !isPrivacyManifest(path)) recent.push(noteItem(path, naming));
  }
  return recent;
}

/**
 * Folder destinations for "Move to…".
 *
 * The root is a real destination, labelled `/` — notes do live there, and a
 * picker that cannot name the root cannot undo a move into a folder.
 *
 * `movingPath` drops itself and everything under it, because a folder cannot
 * move inside itself. That is the same refusal `describeMoveProblem` makes,
 * done a step earlier: a destination that would be rejected should not be
 * offered. Pass `null` — moving nothing, or picking a folder for some other
 * reason — to get every loaded folder.
 *
 * `id` is the destination folder path, exactly what `FileBrowser.move` takes,
 * so the root's id is `""`.
 */
export function folderItems(
  listings: Readonly<Record<string, FolderListing | undefined>>,
  movingPath: string | null,
): PaletteItem[] {
  const folders = new Set<string>([""]);
  for (const folder of knownFolderPaths(listings)) {
    for (const entry of entriesOf(listings, folder)) {
      if (entry.kind === "folder") folders.add(entry.path);
    }
  }

  const items: PaletteItem[] = [];
  for (const path of [...folders].sort()) {
    if (movingPath !== null && (path === movingPath || path.startsWith(`${movingPath}/`))) {
      continue;
    }
    items.push(
      path === ""
        ? { id: "", label: "/", detail: "the root of your context", kind: "folder" }
        : { id: path, label: path, kind: "folder" },
    );
  }
  return items;
}
