import { during } from "../observability/timing/stalls";
import type { CacheScope } from "./keys";
import { treeFollows } from "./mirrorTree";
import { INTERRUPTED_LIST, needsReplacement, parseIndex, serialiseIndex, type MirrorEntry, type MirrorIndex } from "./mirrorIndex";
import type { MirrorStore } from "./mirrorStoreCore";

/**
 * The parsed list of each workspace, held once instead of read again for every
 * question.
 *
 * A large workspace's list is several megabytes of text. Opening a folder,
 * drawing Home and each step of a sync all used to read and parse the whole of
 * it, and each commit wrote the whole of it back. WebKit keeps much of the
 * memory that passes through a page that way: on a Mac the Rust app's page grew
 * past 800 MB while notes were downloading, almost none of it still in use.
 *
 * So the list is parsed once per (store, clearance, workspace), a change is
 * collected on the side, and only what changed is written where the store can
 * take that (`applyIndex`, the Rust app's). A held list is used only while the
 * store says nothing else has touched what it was read from (`revision`), so a
 * sign-out or a forgotten workspace drops it, whoever asked for that. A store that
 * several pages can write (a browser's) says nothing, and is read each time.
 *
 * **What is handed out is shared: never change it.** `updateIndex` hands its
 * caller a draft instead.
 */

interface Held {
  index: MirrorIndex;
  revision: number;
}

const lists = new WeakMap<MirrorStore, Map<string, Held>>();

const keyOf = (scope: CacheScope, workspaceId: string): string => `${scope}\u001f${workspaceId}`;

function keep(store: MirrorStore, scope: CacheScope, workspaceId: string, held: Held): void {
  let mine = lists.get(store);
  if (mine === undefined) lists.set(store, (mine = new Map()));
  mine.set(keyOf(scope, workspaceId), held);
}

/** The list, from memory while it is still what the store holds. */
export async function heldIndex(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
  refresh = false,
): Promise<MirrorIndex | null> {
  const revision = store.revision?.(scope, workspaceId);
  const held = lists.get(store)?.get(keyOf(scope, workspaceId));
  if (held !== undefined) {
    if (!refresh && held.revision === revision) return held.index;
    lists.get(store)?.delete(keyOf(scope, workspaceId));
  }
  const index = parseIndex(await store.readIndex(scope, workspaceId));
  // Written or cleared while this was being read: true a moment ago, and not kept.
  if (index !== null && revision !== undefined && store.revision?.(scope, workspaceId) === revision) {
    keep(store, scope, workspaceId, { index, revision });
  }
  return index;
}

/**
 * A `Map` that reads through to another and remembers only what differs, so an
 * abandoned change leaves the held list as it was.
 */
export class DraftEntries extends Map<string, MirrorEntry> {
  readonly #base: ReadonlyMap<string, MirrorEntry>;
  readonly #gone = new Set<string>();
  /** Changed rows the base has too: counted once in `size`. */
  #over = 0;

  constructor(base: ReadonlyMap<string, MirrorEntry>) {
    super();
    this.#base = base;
  }

  /** What to write: rows to put, and paths to take away. */
  changes(): { put: MirrorEntry[]; remove: string[] } {
    return { put: [...super.values()], remove: [...this.#gone] };
  }

  override get size(): number {
    // `Map`'s own constructor may ask before the fields above are set.
    if (this.#base === undefined) return super.size;
    return this.#base.size - this.#gone.size - this.#over + super.size;
  }

  override get(path: string): MirrorEntry | undefined {
    if (super.has(path)) return super.get(path);
    return this.#gone.has(path) ? undefined : this.#base.get(path);
  }

  override has(path: string): boolean {
    return super.has(path) || (!this.#gone.has(path) && this.#base.has(path));
  }

  override set(path: string, entry: MirrorEntry): this {
    const before = this.#base.get(path);
    if (before !== undefined && same(before, entry)) {
      this.#gone.delete(path);
      if (super.delete(path)) this.#over -= 1;
      return this;
    }
    if (before !== undefined && !super.has(path)) this.#over += 1;
    this.#gone.delete(path);
    return super.set(path, entry);
  }

  override delete(path: string): boolean {
    const had = this.has(path);
    if (super.delete(path) && this.#base.has(path)) this.#over -= 1;
    if (this.#base.has(path)) this.#gone.add(path);
    return had;
  }

  override clear(): void {
    super.clear();
    this.#over = 0;
    for (const path of this.#base.keys()) this.#gone.add(path);
  }

  override *entries(): MapIterator<[string, MirrorEntry]> {
    for (const [path, entry] of this.#base) {
      if (this.#gone.has(path)) continue;
      yield [path, super.get(path) ?? entry];
    }
    for (const [path, entry] of super.entries()) if (!this.#base.has(path)) yield [path, entry];
  }

  // Walked by path rather than over `entries`, which makes a pair for every row.
  override *keys(): MapIterator<string> {
    for (const path of this.#base.keys()) if (!this.#gone.has(path)) yield path;
    for (const path of super.keys()) if (!this.#base.has(path)) yield path;
  }

  override *values(): MapIterator<MirrorEntry> {
    for (const path of this.keys()) yield this.get(path)!;
  }

  override [Symbol.iterator](): MapIterator<[string, MirrorEntry]> {
    return this.entries();
  }

  override forEach(each: (entry: MirrorEntry, path: string, map: Map<string, MirrorEntry>) => void): void {
    for (const [path, entry] of this.entries()) each(entry, path, this);
  }
}

/**
 * How much newer a row's last confirmation has to be before that alone is
 * written. A walk confirms every row, and is no reason to write every row.
 */
export const CONFIRMED_AGAIN_MS = 24 * 60 * 60 * 1000;

/** Entries are flat, so a field at a time is the whole comparison. */
function same(before: MirrorEntry, after: MirrorEntry): boolean {
  let fields = 0;
  for (const key in after) {
    fields += 1;
    const field = key as keyof MirrorEntry;
    if (before[field] === after[field]) continue;
    if (field !== "syncedAt" || after.syncedAt - before.syncedAt >= CONFIRMED_AGAIN_MS) return false;
  }
  for (const _ in before) fields -= 1;
  return fields === 0;
}

function sameFolders(a: MirrorIndex["folders"], b: MirrorIndex["folders"]): boolean {
  if (a.size !== b.size) return false;
  for (const [folder, visibility] of a) if (b.get(folder) !== visibility) return false;
  return true;
}

/** Rows sent to the store at once. */
export const APPLY_ROWS = 500;

/**
 * Write a draft of `before`, and hold the result. `false` when the session the
 * write belongs to has ended, and then nothing held has changed.
 */
export async function commitDraft(
  store: MirrorStore,
  epoch: number,
  scope: CacheScope,
  workspaceId: string,
  before: MirrorIndex | null,
  draft: MirrorIndex & { entries: DraftEntries },
  expected?: number,
): Promise<boolean> {
  const { put, remove } = during("list-write", () => draft.entries.changes());
  const { entries: _entries, ...rest } = draft;
  const folders = before !== null && sameFolders(before.folders, draft.folders) ? before.folders : draft.folders;
  // A failed read looks like an absent list. Replace it in full so that a
  // previously visible row absent from the new manifest cannot survive.
  const replace = before === null ? store.wholeFirst : needsReplacement(before);
  if (store.applyIndex !== undefined && !replace) {
    const meta = during("list-write", () => JSON.stringify({ ...rest, folders: [...folders] }));
    // Each apply is atomic. Mark a multi-batch list incomplete alongside the
    // first rows, then publish the sync markers only alongside the last rows.
    // A small update (even just metadata) takes a single transaction.
    const count = Math.max(put.length, remove.length);
    for (let at = 0; ; at += APPLY_ROWS) {
      const end = at + APPLY_ROWS;
      const final = end >= count;
      let state: string | null = final ? meta : null;
      if (!final && at === 0) {
        state = during("list-write", () => JSON.stringify({
          v: draft.v, folders: [...folders], lastSyncedAt: before?.lastSyncedAt, ...INTERRUPTED_LIST,
        }));
      }
      if (!(await store.applyIndex(epoch, scope, workspaceId, put.slice(at, end), remove.slice(at, end), state, expected))) return false;
      if (final) break;
      if (expected !== undefined) expected += 1;
    }
  } else if (!(await store.writeIndex(epoch, scope, workspaceId, serialiseIndex(draft), expected))) {
    return false;
  }
  const revision = store.revision?.(scope, workspaceId);
  if (revision === undefined || (expected !== undefined && revision !== expected + 1)) return true;
  // Copied, so whoever is still walking the list it had sees that list whole.
  // The rows themselves are shared: this is a table of pointers.
  // And the same table where no row changed, which says so to what is drawn from it.
  const entries = during("list-write", () => {
    if (before !== null && put.length === 0 && remove.length === 0) return before.entries;
    const updated = new Map(before?.entries);
    for (const path of remove) updated.delete(path);
    for (const entry of put) updated.set(entry.path, entry);
    return updated;
  });
  if (before !== null) treeFollows(before.entries, entries, [...remove, ...put.map((entry) => entry.path)]);
  keep(store, scope, workspaceId, { index: { ...rest, folders, entries }, revision });
  return true;
}
