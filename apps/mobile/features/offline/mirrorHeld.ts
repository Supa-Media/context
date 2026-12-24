import type { CacheScope } from "./keys";
import { parseIndex, serialiseIndex, type MirrorEntry, type MirrorIndex } from "./mirrorIndex";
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
): Promise<MirrorIndex | null> {
  const revision = store.revision?.(scope, workspaceId);
  const held = lists.get(store)?.get(keyOf(scope, workspaceId));
  if (held !== undefined) {
    if (held.revision === revision) return held.index;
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

  override *keys(): MapIterator<string> {
    for (const [path] of this.entries()) yield path;
  }

  override *values(): MapIterator<MirrorEntry> {
    for (const [, entry] of this.entries()) yield entry;
  }

  override [Symbol.iterator](): MapIterator<[string, MirrorEntry]> {
    return this.entries();
  }

  override forEach(each: (entry: MirrorEntry, path: string, map: Map<string, MirrorEntry>) => void): void {
    for (const [path, entry] of this.entries()) each(entry, path, this);
  }
}

/** Entries are flat, so a field at a time is the whole comparison. */
function same(a: MirrorEntry, b: MirrorEntry): boolean {
  const keys = Object.keys(a) as (keyof MirrorEntry)[];
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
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
): Promise<boolean> {
  const { put, remove } = draft.entries.changes();
  const { entries: _entries, folders, ...rest } = draft;
  if (store.applyIndex !== undefined) {
    const meta = JSON.stringify({ ...rest, folders: [...folders] });
    // The rows first and what the list says of itself last. Stopping between
    // the two leaves an older statement over newer rows, which the next sync
    // compares and corrects. A list that does not exist yet needs it first.
    if (before === null && !(await store.applyIndex(epoch, scope, workspaceId, [], [], meta))) return false;
    for (let at = 0; at < put.length || at < remove.length; at += APPLY_ROWS) {
      const rows = [put.slice(at, at + APPLY_ROWS), remove.slice(at, at + APPLY_ROWS)] as const;
      if (!(await store.applyIndex(epoch, scope, workspaceId, rows[0], rows[1], null))) return false;
    }
    if (!(await store.applyIndex(epoch, scope, workspaceId, [], [], meta))) return false;
  } else if (!(await store.writeIndex(epoch, scope, workspaceId, serialiseIndex(draft)))) {
    return false;
  }
  const revision = store.revision?.(scope, workspaceId);
  if (revision === undefined) return true;
  // Copied, so whoever is still walking the list it had sees that list whole.
  // The rows themselves are shared: this is a table of pointers.
  const entries = new Map(before?.entries);
  for (const path of remove) entries.delete(path);
  for (const entry of put) entries.set(entry.path, entry);
  keep(store, scope, workspaceId, { index: { ...rest, folders, entries }, revision });
  return true;
}
