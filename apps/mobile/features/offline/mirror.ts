import { currentEpoch } from "./epoch";
import type { Cached } from "./cache";
import { CACHE_SCOPES, readableAt, type CacheScope } from "./keys";
import { utf8Length } from "./mirrorPath";
import type { MirrorSlot, MirrorStore } from "./mirrorStoreCore";
import type { FolderListing, OpenNote, Visibility } from "../console/files/types";

/**
 * Every note a person can see, on the device — the rules, over a `MirrorStore`.
 *
 * `cache.ts` holds what somebody happened to open, bounded to 200 records in a
 * five-megabyte store. The mirror holds the whole of each context the person
 * can reach, reconciled with the bucket whenever there is a connection
 * (`mirrorSync.ts`), so a phone on a train can open a note nobody opened
 * before and browse a folder nobody expanded. It is still a **disposable
 * derivative** (non-negotiable #3): deleting all of it loses nothing but a
 * download, and nothing here is ever the only copy of anything. A person's
 * typing is not in the mirror at all — drafts and the queue stay in
 * `cache.ts`/`outbox.ts`, unbounded and never evicted — and that separation is
 * what lets the mirror be pruned freely.
 *
 * ## The shape on the device
 *
 * One **index** per (clearance, workspace) — path → version, size, the
 * visibility fields a listing would carry, `readOnly`, `encrypted`, when the
 * bucket last confirmed it — plus one **body record** per note, stored as
 * `{ path, etag, text }`. The index is the commit point: a body is only served
 * when the index names it *and* the record's own path and etag match the
 * entry. So a body written by a sync that died before its index write is
 * unreachable rather than stale, and a hashed filename that collided
 * (`mirrorPath.ts`) reads as a miss rather than as another note's text.
 *
 * ## The clearance is in the address, as it is for the cache
 *
 * An index is filed under the tier it was read at (`keys.ts` carries the whole
 * argument), and read through `readableAt`: an owner may be served a copy a
 * `team` session took, a `team` session never an owner's. `unknown` reads and
 * writes nothing — `CacheScope` excludes it, so there is no way to spell it.
 *
 * ## The ancestor rule
 *
 * A three-way merge needs the body at the version the draft was typed against
 * (`EditorState.draftBase`, `RestoredDraft.baseEtag`), and `offerMerge` will
 * only call a copy an ancestor when its etag *is* that version. The read cache
 * got that for free by accident — nothing overwrote a note nobody reopened. A
 * mirror overwrites every changed note on every sync, so without a rule it
 * would destroy exactly the ancestor a queued edit needs, on the reconnection
 * that is about to conflict it.
 *
 * So each entry can hold one more body, in the `base` slot: **whenever a
 * newer version is about to replace a body whose etag some pending local work
 * is based on, the old body is copied to `base` first.** "Pending local work"
 * is whatever `Needed` answers — the queue, the drafts, and what the open
 * editor holds (`mirrorHolds.ts`). The base goes when nothing needs it any
 * more, and always when the note turns out to be encrypted: an ancestor of a
 * note that is now ciphertext is plaintext this device was asked to stop
 * holding.
 */

export {
  MIRROR_INDEX_VERSION,
  emptyIndex,
  parseIndex,
  serialiseIndex,
  type ChangeCursor,
  type IncompleteReason,
  type MirrorEntry,
  type MirrorIndex,
} from "./mirrorIndex";
export { treeOf } from "./mirrorTree";
import { commitDraft, DraftEntries, heldIndex } from "./mirrorHeld";
import { emptyIndex, type MirrorEntry, type MirrorIndex } from "./mirrorIndex";
import { treeOf } from "./mirrorTree";
import { quickRead } from "./mirrorQuickRead";

/**
 * Whether the console opens a path as a note, and so whether the mirror
 * downloads it. The same test `paths.ts` uses (`isMarkdown`), spelled here so
 * this module does not pull the file browser's helpers into every importer.
 */
export function isNotePath(path: string): boolean {
  return path.toLowerCase().endsWith(".md");
}

/**
 * Which etags some local work is based on, per path.
 *
 * A function rather than a set so the caller decides where the answer comes
 * from — `mirrorHolds.neededEtags` reads the queue, the drafts and the open
 * editor, and a test passes a literal.
 */
export type Needed = (path: string) => ReadonlySet<string>;

export const NOTHING_NEEDED: Needed = () => new Set();

export async function readIndex(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
): Promise<MirrorIndex | null> {
  return heldIndex(store, scope, workspaceId);
}

interface BodyRecord {
  path: string;
  etag: string;
  text: string;
}

/** The body at `etag` for `path`, or `null` — including for a record that is some other note's. */
async function readBody(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
  slot: MirrorSlot,
  path: string,
  etag: string,
): Promise<string | null> {
  const raw = await store.readBody(scope, workspaceId, slot, path);
  if (raw === null) return null;
  try {
    const record = JSON.parse(raw) as Partial<BodyRecord>;
    if (record?.path !== path || record.etag !== etag || typeof record.text !== "string") {
      return null;
    }
    return record.text;
  } catch {
    return null;
  }
}

function writeBody(
  store: MirrorStore,
  epoch: number,
  scope: CacheScope,
  workspaceId: string,
  slot: MirrorSlot,
  record: BodyRecord,
): Promise<boolean> {
  return store.writeBody(epoch, scope, workspaceId, slot, record.path, JSON.stringify(record));
}

/* ---------------------------------- locks --------------------------------- */

/*
  Read-modify-write of one index is serialised per (clearance, workspace) in
  this process. The store's own queue orders single operations; this orders the
  *sequence* — read the index, write some bodies, write the index — so a note
  opened while a sync batch is being committed cannot have its entry dropped by
  the batch's older copy of the index. Keyed per store instance, so the tests'
  many stores do not wait on each other.
*/
const locks = new WeakMap<MirrorStore, Map<string, Promise<unknown>>>();

function withLock<T>(store: MirrorStore, key: string, work: () => Promise<T>): Promise<T> {
  let held = locks.get(store);
  if (held === undefined) {
    held = new Map();
    locks.set(store, held);
  }
  const previous = held.get(key) ?? Promise.resolve();
  const next = previous.then(work, work);
  const settledNext = next.catch(() => {});
  held.set(key, settledNext);
  void settledNext.then(() => {
    if (held!.get(key) === settledNext) held!.delete(key);
  });
  return next;
}

/**
 * Change one index under its lock, and write it back — or not.
 *
 * `change` may read and write bodies through `store` with the same `epoch`,
 * and answers `false` to abandon the write-back (the session ended part-way).
 * `create` decides whether an index that does not exist yet is started: a sync
 * or a note read starts one; remembering folder names does not, because an
 * index is what says "this context is mirrored" and a listing is not that.
 */
export function updateIndex(
  store: MirrorStore,
  epoch: number,
  scope: CacheScope,
  workspaceId: string,
  change: (index: MirrorIndex) => Promise<boolean> | boolean,
  options: { create: boolean } = { create: true },
): Promise<boolean> {
  const cleared = store.clearRevision?.(workspaceId);
  const ended = () => cleared === null || currentEpoch() !== epoch || store.clearRevision?.(workspaceId) !== cleared;
  return withLock(store, `${scope}\u001f${workspaceId}`, async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (ended()) return false;
      const revision = store.wholeFirst ? store.revision?.(scope, workspaceId) : undefined;
      const existing = await heldIndex(store, scope, workspaceId, attempt > 0);
      if (ended() || (existing === null && !options.create)) return false;
      const from = existing ?? emptyIndex();
      const draft = { ...from, folders: new Map(from.folders), entries: new DraftEntries(from.entries) };
      if (!(await change(draft)) || ended()) return false;
      if (await commitDraft(store, epoch, scope, workspaceId, existing, draft, revision)) return true;
      // A repair by carry can change the revision while a draft awaits I/O.
      // Reapply it to fresh rows, unless this session or workspace has gone.
      if (revision === undefined || ended()) return false;
    }
    throw new Error("Mirror list kept changing during save");
  });
}

/* ------------------------------ the ancestor ------------------------------ */

/**
 * Put one version of a note into an index that may already hold another, and
 * keep the ancestor anybody's typing still needs. See the file comment.
 *
 * Answers the `base` the entry should now carry, or `false` when a body write
 * was refused by the barrier — the session ended — so the caller abandons the
 * index write that would have named it.
 */
export async function placeBody(
  store: MirrorStore,
  epoch: number,
  scope: CacheScope,
  workspaceId: string,
  index: MirrorIndex,
  incoming: { path: string; etag: string; text: string; encrypted: boolean },
  needed: Needed,
): Promise<false | { base: string | undefined }> {
  const { path } = incoming;
  const existing = index.entries.get(path);
  const wanted = needed(path);
  let base = existing?.base;

  if (incoming.encrypted) {
    // Ciphertext now: whatever ancestor this device holds is plaintext it was
    // asked to stop holding, and nothing can merge against an envelope anyway.
    base = undefined;
  } else if (
    existing?.body === true &&
    existing.etag !== incoming.etag &&
    wanted.has(existing.etag) &&
    existing.encrypted !== true
  ) {
    const text = await readBody(store, scope, workspaceId, "current", path, existing.etag);
    if (text !== null) {
      const kept = await writeBody(store, epoch, scope, workspaceId, "base", {
        path,
        etag: existing.etag,
        text,
      });
      if (!kept) return false;
      base = existing.etag;
    } else if (await readBody(store, scope, workspaceId, "base", path, existing.etag) !== null) {
      // A prior attempt may already have saved the ancestor and replaced current.
      base = existing.etag;
    }
  } else if (base !== undefined && !wanted.has(base)) {
    base = undefined;
  }

  if (incoming.encrypted || (existing?.base !== undefined && base === undefined)) {
    await store.removeBody(scope, workspaceId, "base", path);
  }

  const written = await writeBody(store, epoch, scope, workspaceId, "current", {
    path,
    etag: incoming.etag,
    text: incoming.text,
  });
  if (!written) return false;
  return { base };
}

function entryOf(note: OpenNote, now: number, previous?: MirrorEntry): MirrorEntry {
  return {
    path: note.path,
    etag: note.etag,
    rawEtag: note.rawEtag ?? note.etag,
    ...(note.noteId ? { noteId: note.noteId } : {}),
    size: utf8Length(note.text),
    ...(previous?.updatedAt !== undefined ? { updatedAt: previous.updatedAt } : {}),
    visibility: note.visibility,
    inherited: note.inherited,
    exception: note.exception,
    readOnly: note.readOnly,
    ...(note.encrypted === true ? { encrypted: true } : {}),
    body: true,
    syncedAt: now,
  };
}

/**
 * A note no listing named yet is now here. Neither a list like the last nor what changed since it would say when the
 * note is lost, so the next list is whole, and read.
 */
function leaveUnnamed(index: MirrorIndex): void {
  delete index.said;
  delete index.changes;
}

/**
 * Put notes the bucket just returned into the mirror, in one index write.
 *
 * The one writer both halves use: a note opened online (`rememberNote`) and a
 * batch a sync fetched (`mirrorSync.ts`). One, because the ancestor rule has
 * to hold for both — an online open overwriting the ancestor is the same loss
 * as a sync doing it, and it is the older of the two: the read cache did it
 * too, whenever a note with a parked write was opened online.
 *
 * `listedOnly` is for a download, which can take minutes: a note no longer in the index left it meanwhile (a newer
 * listing dropped it, because this person may no longer read it), and saving it would put it back. Judged under the
 * index's lock, so no listing can land between the check and the write.
 */
export function putMirroredNotes(
  store: MirrorStore,
  epoch: number,
  scope: CacheScope,
  workspaceId: string,
  notes: readonly (OpenNote & { updatedAt?: number })[],
  needed: Needed,
  now: number,
  options: { listedOnly?: boolean } = {},
): Promise<boolean> {
  return updateIndex(store, epoch, scope, workspaceId, async (index) => {
    for (const note of notes) {
      if (!index.entries.has(note.path)) {
        if (options.listedOnly === true) continue;
        leaveUnnamed(index);
      }
      const placed = await placeBody(
        store,
        epoch,
        scope,
        workspaceId,
        index,
        { path: note.path, etag: note.etag, text: note.text, encrypted: note.encrypted === true },
        needed,
      );
      if (placed === false) return false;
      const entry = entryOf(note, now, index.entries.get(note.path));
      if (note.updatedAt !== undefined) entry.updatedAt = note.updatedAt;
      if (placed.base !== undefined) entry.base = placed.base;
      index.entries.set(note.path, entry);
    }
    return true;
  });
}

/**
 * Drop one note from the mirror at every clearance — both bodies and the entry.
 *
 * For the one case where a copy has to go *now*: a note that has just become
 * ciphertext, whose mirrored body is the plaintext the lock was meant to be the
 * last of. The bodies go first and unconditionally (a removal needs no epoch),
 * so even a write-back refused by an ended session leaves nothing readable.
 */
export async function forgetMirroredNote(
  store: MirrorStore,
  epoch: number,
  workspaceId: string,
  path: string,
): Promise<void> {
  for (const scope of CACHE_SCOPES) {
    await store.removeBody(scope, workspaceId, "current", path);
    await store.removeBody(scope, workspaceId, "base", path);
    await updateIndex(
      store,
      epoch,
      scope,
      workspaceId,
      (index) => {
        return index.entries.delete(path);
      },
      { create: false },
    );
  }
}

/**
 * Remember the folder defaults a listing reported, for the badges offline.
 * Never starts an index — see `updateIndex`.
 */
export function rememberMirroredFolders(
  store: MirrorStore,
  epoch: number,
  scope: CacheScope,
  workspaceId: string,
  listing: FolderListing,
): Promise<boolean> {
  return updateIndex(
    store,
    epoch,
    scope,
    workspaceId,
    (index) => {
      let changed = false;
      const note = (path: string, visibility: Visibility) => {
        if (index.folders.get(path) !== visibility) {
          index.folders.set(path, visibility);
          changed = true;
        }
      };
      note(listing.path, listing.folderDefault);
      for (const entry of listing.entries) {
        if (entry.kind === "folder") note(entry.path, entry.visibility);
      }
      return changed;
    },
    { create: false },
  );
}

/* ------------------------------- the reads -------------------------------- */

function noteOf(entry: MirrorEntry, text: string): OpenNote {
  return {
    path: entry.path,
    text,
    etag: entry.etag,
    ...(entry.noteId ? { noteId: entry.noteId } : {}),
    ...(entry.rawEtag === undefined ? {} : { rawEtag: entry.rawEtag }),
    visibility: entry.visibility,
    inherited: entry.inherited,
    exception: entry.exception,
    readOnly: entry.readOnly,
    ...(entry.encrypted === true ? { encrypted: true } : {}),
  };
}

/** The mirrored note, served under the clearances `scope` may read. */
export async function mirroredNote(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
  path: string,
): Promise<Cached<OpenNote> | null> {
  const quick = await quickRead(store, scope, workspaceId, path);
  if (quick !== undefined) return quick && { value: noteOf(quick.entry, quick.text), cachedAt: quick.entry.syncedAt };
  for (const at of readableAt(scope)) {
    const entry = (await readIndex(store, at, workspaceId))?.entries.get(path);
    if (entry === undefined || !entry.body) continue;
    const text = await readBody(store, at, workspaceId, "current", path, entry.etag);
    if (text !== null) return { value: noteOf(entry, text), cachedAt: entry.syncedAt };
  }
  return null;
}

/** As `mirroredBodyAt`, for a version the database named. */
export const readNoteBodyAt = (store: MirrorStore, at: CacheScope, workspaceId: string, path: string, etag: string) =>
  readBody(store, at, workspaceId, "current", path, etag);

/**
 * One entry's current body, read at exactly the clearance `at` and nowhere
 * else — unlike `mirroredNote`, which walks `readableAt`.
 *
 * For the device search (`mirrorSearch.ts`), which searches one index and must
 * read only the bodies that index names: an entry from the `team` index paired
 * with a body from the `private` slot would be a private note's text answering
 * a query nobody at that clearance may ask. The record's own path and etag are
 * checked as for every other read, so a body the index has moved past is a miss.
 */
export function mirroredBodyAt(
  store: MirrorStore,
  at: CacheScope,
  workspaceId: string,
  entry: MirrorEntry,
): Promise<string | null> {
  if (!entry.body) return Promise.resolve(null);
  return readBody(store, at, workspaceId, "current", entry.path, entry.etag);
}

/**
 * The body a three-way merge may use as the ancestor of a draft based on
 * `baseEtag`: the current copy if it is at that version, the held `base` if
 * that is, and otherwise the current copy anyway — so `offerMerge` sees an
 * etag that does not match and says "moved on", which is the true sentence,
 * rather than "cleared".
 */
export async function mirroredAncestor(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
  path: string,
  baseEtag: string | null,
): Promise<{ text: string; etag: string } | null> {
  let fallback: { text: string; etag: string } | null = null;
  for (const at of readableAt(scope)) {
    const entry = (await readIndex(store, at, workspaceId))?.entries.get(path);
    if (!entry?.body || entry.encrypted) continue;
    if (baseEtag !== null) {
      const text = await readBody(store, at, workspaceId, "base", path, baseEtag);
      if (text !== null) return { text, etag: baseEtag };
    }
    const text = await readBody(store, at, workspaceId, "current", path, entry.etag);
    if (text === null) continue;
    if (baseEtag !== null && entry.etag === baseEtag) return { text, etag: entry.etag };
    fallback ??= { text, etag: entry.etag };
  }
  return fallback;
}

/** The index this clearance is served, or `null` when nothing is mirrored for it. */
export async function readableIndex(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
): Promise<MirrorIndex | null> {
  for (const at of readableAt(scope)) {
    const index = await readIndex(store, at, workspaceId);
    if (index !== null) return index;
  }
  return null;
}

/** A folder's listing, derived from the index, for any folder — opened before or not. */
export async function mirroredListing(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
  folder: string,
): Promise<Cached<FolderListing> | null> {
  const index = await readableIndex(store, scope, workspaceId);
  if (index === null) return null;
  const listing = listingOf(index, folder);
  if (listing === null) return null;
  return { value: listing, cachedAt: index.lastSyncedAt ?? newestSync(index) };
}

function newestSync(index: MirrorIndex): number {
  let newest = 0;
  for (const entry of index.entries.values()) newest = Math.max(newest, entry.syncedAt);
  return newest;
}

/**
 * One folder's children as `listFiles` would draw them, from paths.
 *
 * `null` for a folder the device knows nothing about — the same answer the
 * offline tree gave for a folder that had never been expanded, and the one
 * that makes it disappear rather than render empty. The root is always an
 * answer once there is an index. A folder the index names on its own (an
 * empty one the manifest listed) is an answer too: empty, not unknown.
 *
 * `truncated` is `false` because this is not a page of anything; whether the
 * mirror as a whole is complete is `mirrorStatus`'s to say, once, rather than
 * every folder's.
 */
export function listingOf(index: MirrorIndex, folder: string): FolderListing | null {
  return treeOf(index).get(folder) ?? null;
}

export interface MirroredTree extends Cached<Map<string, FolderListing>> {
  /** The walk behind it named everything: a folder it lacks is gone. */
  complete: boolean;
  /** When that walk started — what the tree is at least as new as. */
  listedAt: number;
}

/** The whole tree this clearance is served, or `null` when nothing is mirrored for it. */
export async function mirroredTree(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
): Promise<MirroredTree | null> {
  const index = await readableIndex(store, scope, workspaceId);
  if (index === null) return null;
  const cachedAt = index.lastSyncedAt ?? newestSync(index);
  return {
    value: treeOf(index),
    cachedAt,
    // An index written before `listedComplete` existed says only whether its
    // bodies were complete, which implies its listing was.
    complete: index.listedComplete ?? index.complete ?? false,
    listedAt: index.listedAt ?? cachedAt,
  };
}

/**
 * Take in copies the old read cache held, for paths the mirror does not have.
 *
 * Once a device has a mirror, the per-note cache in `cache.ts` is the same
 * question answered worse, and it is retired rather than kept beside the
 * mirror: two stores answering "what is this note offline" is two answers that
 * can disagree, and the older one is exactly the one a lost grant could leave
 * readable. But a copy in it may be the **ancestor** of an edit queued before
 * the upgrade, and throwing it away would take that edit's Merge with it. So
 * each copy moves in at the clearance it was filed under, dated by when it was
 * read — and only where the mirror has nothing, because a mirrored version is
 * newer than any cached one by construction. The next complete sync prunes
 * whatever of it is no longer visible, exactly as it would its own.
 */
export function adoptCachedNotes(
  store: MirrorStore,
  epoch: number,
  scope: CacheScope,
  workspaceId: string,
  copies: readonly Cached<OpenNote>[],
): Promise<boolean> {
  return updateIndex(store, epoch, scope, workspaceId, async (index) => {
    let adopted = false;
    for (const copy of copies) {
      const note = copy.value;
      if (index.entries.has(note.path)) continue;
      const written = await writeBody(store, epoch, scope, workspaceId, "current", {
        path: note.path,
        etag: note.etag,
        text: note.text,
      });
      if (!written) return false;
      index.entries.set(note.path, entryOf(note, copy.cachedAt));
      leaveUnnamed(index);
      adopted = true;
    }
    return adopted;
  });
}
