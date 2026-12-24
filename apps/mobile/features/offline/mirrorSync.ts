import type { CacheScope } from "./keys";
import {
  isNotePath,
  putMirroredNotes,
  readIndex,
  updateIndex,
  type IncompleteReason,
  type MirrorEntry,
  type MirrorIndex,
  type Needed,
} from "./mirror";
import type { MirrorStore } from "./mirrorStoreCore";
import type { OpenNote, Visibility } from "../console/files/types";
import type { VisibilityTier } from "../console/visibility";
import { isObjectMarker, listForSync, type ContextListing } from "./mirrorListing";

export { MAX_MANIFEST_PAGES, listContext, listForSync, type ContextListing } from "./mirrorListing";

/**
 * Keeping the mirror in step with the bucket: list, compare, fetch, prune.
 *
 * Per context, at the clearance this person has in it:
 *
 *  1. **Page `syncManifest`** until its cursor is `null`. Every entry is a
 *     path the server's `canSee` kept at this clearance, with the version the
 *     store listed. A key ending in `/` is a folder marker somebody's tool
 *     made, and is skipped.
 *  2. **Compare with the index.** A note is fetched when it is new, when its
 *     version changed, or when the manifest gave no version at all — "the
 *     store gave none" is never "unchanged".
 *  3. **`readNotes` in batches of at most fifty**, two batches in flight. A
 *     `deferred` path (the server's byte budget) is asked for again; a
 *     `FILE_NOT_FOUND` is an answer about that path and drops it; any other
 *     refusal leaves the local copy as it was and counts as not done.
 *  4. **Prune — only after a complete listing.** A manifest that said
 *     `truncated`, a page that failed, a cursor that did not move: each makes
 *     what arrived a floor rather than a list, and a path missing from a floor
 *     is not evidence of anything. When the listing *was* complete, every note
 *     not in it leaves the device, body and all. That one rule is what closes
 *     the gap the read cache had, where a group grant lost on another machine
 *     left the notes it had covered readable here until an age bound reached
 *     them: every complete sync re-derives, from the server's own filter, what
 *     this device may hold.
 *
 * **Contexts are synced one after another**, for the reason `drainAll.ts`
 * drains queues one after another: every call here is a round trip on the
 * customer's bucket, on their request quota. Within a context two batches may
 * be in flight, which halves the wall time of a first sync without making the
 * bucket answer fifty reads twice at once more than it has to.
 *
 * **The session is checked before every write-back**, and the store checks it
 * again inside its own queue (`mirrorStoreCore.ts`). A first sync can take
 * minutes; a sign-out in the middle of it must not have the rest of it land.
 *
 * **Never from a remembered list.** The caller passes the live context list,
 * because a remembered list is a memory, not an answer — and pruning or
 * downloading from a memory is the mistake `useLiveConsoleData` already
 * refuses for the departed-context purge.
 */

/** One `syncManifest` entry. Mirrors `ManifestEntry` in `apps/convex/functions/lib/fileOps.ts`. */
export interface ManifestEntry {
  path: string;
  etag?: string;
  size?: number;
  updatedAt?: number;
  visibility: Visibility;
  inherited: Visibility;
  exception: boolean;
  readOnly: boolean;
}

/** One `syncManifest` folder. Mirrors `ManifestFolder` in `lib/fileOps.ts`. */
export interface ManifestFolder {
  path: string;
  visibility: Visibility;
}

export interface ManifestPage {
  entries: ManifestEntry[];
  /**
   * Every folder the tree would draw at this clearance, empty ones included.
   * Absent from a server older than the field, and then the folders are
   * whatever the paths imply.
   */
  folders?: ManifestFolder[];
  cursor: string | null;
  truncated: boolean;
  manifestUsable: boolean;
  /** First page of a tree table walk: where a catch-up after it starts. */
  since?: number;
  /** First page of a tree table walk: the `privacy.md` version it was judged by, or the object's marker (`isObjectMarker`). */
  privacy?: string | null;
  /** The server is not sure this page is whole: the first page's marker is not kept. */
  unsure?: boolean;
}

/** One page of the server's change log. Mirrors `TreeChangesResult` on the server. */
export interface ChangesPage {
  full: boolean;
  entries: ManifestEntry[];
  folders: ManifestFolder[];
  gone: string[];
  goneFolders: string[];
  since: number;
  after: string;
  more: boolean;
  privacy: string | null;
  manifestUsable: boolean;
}

/** One `readNotes` result. Mirrors `BatchRead` in `lib/fileOps.ts`. */
export type BatchRead =
  | { path: string; outcome: "read"; note: OpenNote & { encrypted?: boolean } }
  | { path: string; outcome: "error"; code: string; message: string }
  | { path: string; outcome: "deferred" };

export interface MirrorProgress {
  /** Notes the manifest listed — the denominator of "340 of 1,204". */
  total: number;
  /** On this device at their current version: already current, or fetched by this run. */
  done: number;
}

export interface MirrorSyncDeps {
  store: MirrorStore;
  /** Must reject rather than hang — the caller wraps the Convex action in a timeout. */
  manifest: (workspaceId: string, cursor: string | undefined) => Promise<ManifestPage>;
  /** What changed since a cursor (`syncTreeChanges`). Absent: every run walks. Must reject rather than hang. */
  changes?: (workspaceId: string, cursor: { since: number; after: string; privacy: string }) => Promise<ChangesPage>;
  /** What changed was not all learned (the object busy, no network): the marker stands, and is to be asked with again soon. */
  onUnanswered?: (workspaceId: string) => void;
  readNotes: (workspaceId: string, paths: string[]) => Promise<BatchRead[]>;
  /**
   * Whether this device keeps a note's body (`downloadChoice.ts`): `false`
   * for Archive and for a workspace kept online only. Absent: every note.
   * A note it does not keep is still listed, never fetched, and a body it
   * already holds is dropped unless local work is based on it.
   */
  keepsBody?: (workspaceId: string, path: string) => boolean;
  /** Whether this workspace is online only on this device now. A catch-up is only from a walk under the same choice. */
  onlineOnly?: (workspaceId: string) => boolean;
  /** Which versions local work is based on, asked before every write-back. */
  needed: (workspaceId: string) => Promise<Needed>;
  /** The session this run belongs to, as `epoch.ts` numbers it. */
  epoch: number;
  mine: () => boolean;
  now: () => number;
  onProgress?: (workspaceId: string, progress: MirrorProgress) => void;
  /** Every path and folder, no bodies, is in the index: the tree redraws before notes arrive. */
  onListed?: (workspaceId: string) => void;
  /** This run committed new note bodies, which `onListed` came before. */
  onFetched?: (workspaceId: string) => void;
  /** A catch-up found nothing changed, so nothing was written: the copy is current as of now. */
  onChecked?: (workspaceId: string) => void;
  /** Tests only. */
  batchSize?: number;
  concurrency?: number;
  maxPages?: number;
}

export interface MirrorRun {
  workspaceId: string;
  scope: CacheScope;
  complete: boolean;
  incomplete?: IncompleteReason;
  fetched: number;
  pruned: number;
  remaining: number;
  /** The session ended part-way and nothing more was written. */
  aborted?: boolean;
}

/** `READ_BATCH_PATHS` on the server. More is refused before the bucket is opened. */
export const MIRROR_BATCH = 50;
/** Notes written per index commit. See `commit` in `syncContext`. */
export const COMMIT_NOTES = 250;
/** Or fewer, once this much text is waiting — the memory a commit holds. */
export const COMMIT_BYTES = 4 * 1024 * 1024;
/** Batches in flight within one context. */
export const MIRROR_CONCURRENCY = 2;


/**
 * Commit a listing's metadata to the index, before any body is fetched.
 *
 * A path new to the device becomes an entry with no body — drawn in the tree,
 * never served as a note, and never counted as on the device. An existing
 * entry takes the listing's visibility fields (they change without the
 * version changing, when `privacy.md` does) but keeps the version its body is
 * at, so the fetch that follows still sees what changed. A complete listing
 * prunes what it did not name, exactly as the end of a sync always has; an
 * incomplete one prunes nothing.
 *
 * A listing older than the one the index was last committed from is dropped:
 * two walks can overlap — a sync's and the console's own refresh — and the
 * older must not undo the newer.
 *
 * **Where the next catch-up starts moves on only once every body this listing
 * names is here**: now when none is missing, else when `fetchContext` has
 * read them. Moved on before, an app closed mid-download, or a refresh that
 * reads no bodies, left a note at its old version that no catch-up would name
 * again. Asking twice from the same place is safe for files: the answer names
 * the same ones, as they are then. It is not for folders: one that came and
 * went since is left out, so a catch-up's folders are taken only with its
 * place (`takeChanges`). A walk also waits for a body to drop.
 */
export async function commitListing(
  deps: MirrorSyncDeps,
  listing: ContextListing,
): Promise<{ pruned: number } | null> {
  const { store, epoch } = deps;
  const { scope, workspaceId, listed, complete } = listing;
  const now = deps.now();
  let pruned = 0;
  const kept = (path: string) => isNotePath(path) && (deps.keepsBody?.(workspaceId, path) ?? true);
  const committed = await updateIndex(store, epoch, scope, workspaceId, async (index) => {
    if (index.listedAt !== undefined && index.listedAt > listing.listedAt) return false;
    for (const entry of listed.values()) {
      const local = index.entries.get(entry.path);
      if (local === undefined) {
        index.entries.set(entry.path, {
          ...fieldsOf(entry),
          // A note's `etag` is its body's version, and it has none yet.
          etag: isNotePath(entry.path) ? "" : (entry.etag ?? ""),
          ...(entry.size !== undefined ? { size: entry.size } : {}),
          body: false,
          syncedAt: now,
        });
        continue;
      }
      index.entries.set(entry.path, {
        ...local,
        ...fieldsOf(entry),
        ...(!local.body && entry.size !== undefined ? { size: entry.size } : {}),
        ...(!isNotePath(entry.path) ? { etag: entry.etag ?? "" } : {}),
      });
    }
    const delta = listing.delta;
    // A catch-up prunes exactly what it names; a complete walk, what it did not.
    const leaving = delta ? [...delta.gone] : complete ? [...index.entries.keys()].filter((path) => !listed.has(path)) : [];
    for (const path of leaving) {
      if (!index.entries.has(path)) continue;
      await store.removeBody(scope, workspaceId, "current", path);
      await store.removeBody(scope, workspaceId, "base", path);
      index.entries.delete(path);
      pruned += 1;
    }
    if (delta) {
      // Taken below, with the place they were asked from.
    } else if (listing.folders !== null && complete) {
      index.folders = new Map(listing.folders);
    } else if (listing.folders !== null) {
      for (const [folder, visibility] of listing.folders) index.folders.set(folder, visibility);
    } else if (complete) {
      pruneUnoccupiedFolders(index);
    }
    // A catch-up from a whole listing leaves it whole.
    if (!delta) index.listedComplete = complete;
    index.listedAt = listing.listedAt;
    index.manifestUsable = listing.manifestUsable;
    const waiting =
      [...listed.values()].some((entry) => kept(entry.path) && bodyBehind(index.entries.get(entry.path), entry)) ||
      [...index.entries.values()].some((entry) => entry.body && isNotePath(entry.path) && !kept(entry.path));
    if (listing.changes && !waiting) takeChanges(index, listing);
    else if (listing.changes === null || !delta) delete index.changes;
    return true;
  });
  return committed ? { pruned } : null;
}

/**
 * Walk one context's manifest and commit its metadata — no bodies. What the
 * console asks for when a person opens a context, so the tree is current
 * before any download starts. `false` when nothing was committed.
 */
export async function refreshMetadata(
  deps: MirrorSyncDeps,
  target: { workspaceId: string; tier: VisibilityTier },
): Promise<boolean> {
  const listing = await listForSync(deps, target);
  if (listing === null || listing === "aborted" || listing.pagesListed === 0) return false;
  if (listing.unchanged === true) return false;
  const committed = await commitListing(deps, listing);
  if (committed !== null && deps.mine()) deps.onListed?.(listing.workspaceId);
  return committed !== null;
}

/** Sync one context. `null` when there is nothing this run may do for it. */
export async function syncContext(
  deps: MirrorSyncDeps,
  target: { workspaceId: string; tier: VisibilityTier },
): Promise<MirrorRun | null> {
  const listing = await listForSync(deps, target);
  if (listing === null) return null;
  if (listing === "aborted") return abortedRun(target);
  return fetchContext(deps, listing, { committed: false });
}

function abortedRun(target: { workspaceId: string; tier: VisibilityTier }): MirrorRun {
  return {
    workspaceId: target.workspaceId,
    scope: target.tier as CacheScope,
    complete: false,
    fetched: 0,
    pruned: 0,
    remaining: 0,
    aborted: true,
  };
}

/**
 * Commit a listing's metadata (unless `syncAll` already has), then fetch the
 * bodies it says changed, then reconcile.
 */
async function fetchContext(
  deps: MirrorSyncDeps,
  listing: ContextListing & { pagesListed: number },
  options: { committed: { pruned: number } | null | false },
): Promise<MirrorRun> {
  const { store, epoch } = deps;
  const { workspaceId, scope, listed, manifestUsable, pagesListed } = listing;
  let { complete, incomplete } = listing;
  const run: MirrorRun = { workspaceId, scope, complete: false, fetched: 0, pruned: 0, remaining: 0 };
  const aborted = (): MirrorRun => ({ ...run, aborted: true });

  /*
    Nothing listed at all — offline after all, storage not connected, a
    refusal — is not a run that learned anything, so it writes nothing: an
    index created here would make a context with no notes, or one whose
    storage is down, read "only part of this context is on this device".
    Whatever the device already held, and what it said about it, stands.
  */
  if (pagesListed === 0) return { ...run, incomplete: incomplete ?? "interrupted" };

  /*
    The tree first. Metadata is committed before the first body is asked for,
    so a context of ten thousand notes is browsable as soon as its manifest
    has been walked rather than after its last download.
  */
  const committed = options.committed === false ? await commitListing(deps, listing) : options.committed;
  if (options.committed === false && committed !== null) {
    if (!deps.mine()) return aborted();
    deps.onListed?.(workspaceId);
  }
  run.pruned += committed?.pruned ?? 0;
  if (!deps.mine()) return aborted();

  /* ------------------------------- 2. compare ----------------------------- */

  const before = await readIndex(store, scope, workspaceId);
  const kept = (path: string) => isNotePath(path) && (deps.keepsBody?.(workspaceId, path) ?? true);
  const toFetch: string[] = [];
  for (const entry of listed.values()) {
    if (!kept(entry.path)) continue;
    if (bodyBehind(before?.entries.get(entry.path), entry)) toFetch.push(entry.path);
  }

  /* -------------------------------- 3. fetch ------------------------------ */

  // Most recently edited first: what somebody is likeliest to open next is on
  // the device soonest, rather than whatever sorts first by name.
  const queue = [...toFetch].sort(
    (a, b) => (listed.get(b)?.updatedAt ?? 0) - (listed.get(a)?.updatedAt ?? 0),
  );
  const gone = new Set<string>();
  let failed = 0;
  let stopped = false;
  let sessionEnded = false;
  const batchSize = Math.min(deps.batchSize ?? MIRROR_BATCH, MIRROR_BATCH);
  let listedNotes = 0;
  for (const path of listed.keys()) if (kept(path)) listedNotes += 1;
  let current = listedNotes - toFetch.length;
  /*
    A catch-up lists only what changed, so its own count ("0 of 1") is not the
    workspace's: the pill read "0 / 1", then "done" and vanished, then came
    back at "2,828 / 2,831" when the run ended (Dev2, 2026-10-16: "the
    download counter still randomly disappears"). Counted from the index the
    listing was just committed into, the line stays the workspace's own.
  */
  if (listing.delta !== undefined && before !== null) {
    const waiting = new Set(toFetch);
    let notes = 0;
    for (const [path, entry] of before.entries) {
      if (!kept(path)) continue;
      notes += 1;
      if (!entry.body) waiting.add(path);
    }
    for (const path of listed.keys()) if (kept(path) && !before.entries.has(path)) notes += 1;
    listedNotes = notes;
    current = notes - waiting.size;
  }
  const progress = () =>
    deps.onProgress?.(workspaceId, { total: listedNotes, done: current + run.fetched });
  // Said only when there is something to download: a sync that finds nothing
  // changed should not flash "Downloading 1,204 of 1,204" at anybody.
  if (toFetch.length > 0) progress();

  const worker = async (): Promise<void> => {
    while (queue.length > 0 && !stopped && !sessionEnded) {
      const batch = queue.splice(0, batchSize);
      let results: BatchRead[];
      try {
        results = await deps.readNotes(workspaceId, batch);
      } catch {
        // The connection went or the call timed out. Everything not yet read
        // stays as it was; the next run starts from the index.
        failed += batch.length + queue.length;
        queue.length = 0;
        stopped = true;
        incomplete ??= "interrupted";
        return;
      }
      if (!deps.mine()) {
        sessionEnded = true;
        return;
      }
      const read: (OpenNote & { updatedAt?: number })[] = [];
      const deferred: string[] = [];
      for (const result of results) {
        if (!batch.includes(result.path)) continue; // an answer to a question not asked
        if (result.outcome === "read") {
          const updatedAt = listed.get(result.path)?.updatedAt;
          read.push({ ...result.note, ...(updatedAt !== undefined ? { updatedAt } : {}) });
        } else if (result.outcome === "deferred") {
          deferred.push(result.path);
        } else if (result.code === "FILE_NOT_FOUND") {
          gone.add(result.path);
        } else {
          failed += 1;
        }
      }
      const answered = new Set(results.map((result) => result.path));
      for (const path of batch) if (!answered.has(path)) failed += 1;
      if (read.length === 0 && deferred.length === batch.length) {
        // No progress at all — every path deferred and none read. Asking again
        // would ask the same thing forever.
        failed += deferred.length + queue.length;
        queue.length = 0;
        stopped = true;
        return;
      }
      queue.unshift(...deferred);
      if (read.length === 0) continue;
      pending.push(...read);
      pendingBytes += read.reduce((sum, note) => sum + note.text.length, 0);
      if (pending.length >= COMMIT_NOTES || pendingBytes >= COMMIT_BYTES) await commit();
    }
  };

  /*
    Fetched notes are written in commits of up to `COMMIT_NOTES`, not one per
    batch. Every commit rewrites the index, and a first sync of ten thousand
    notes committed per fifty-note batch would write a growing, multi-megabyte
    index two hundred times — on a phone, on the JS thread. A commit writes its
    bodies and then the index that names them, so a run that dies between
    commits leaves bodies nothing names: unreachable, and fetched again next
    time. Nothing is lost that was not a download.
  */
  const pending: (OpenNote & { updatedAt?: number })[] = [];
  let pendingBytes = 0;
  let committing: Promise<void> = Promise.resolve();
  const commit = (): Promise<void> => {
    const notes = pending.splice(0, pending.length);
    pendingBytes = 0;
    committing = committing.then(async () => {
      if (notes.length === 0 || sessionEnded) return;
      const needed = await deps.needed(workspaceId);
      if (!deps.mine()) {
        sessionEnded = true;
        return;
      }
      const written = await putMirroredNotes(store, epoch, scope, workspaceId, notes, needed, deps.now());
      if (!written) {
        sessionEnded = true;
        return;
      }
      run.fetched += notes.length;
      progress();
    });
    return committing;
  };

  await Promise.all(
    Array.from({ length: Math.max(1, deps.concurrency ?? MIRROR_CONCURRENCY) }, () => worker()),
  );
  await commit();
  if (sessionEnded || !deps.mine()) return aborted();

  /* --------------------------- 4. reconcile, prune ------------------------ */

  if (failed > 0) {
    complete = false;
    incomplete ??= "read-failed";
  }
  const needed = await deps.needed(workspaceId);
  if (!deps.mine()) return aborted();
  const now = deps.now();

  const reconciled = await updateIndex(store, epoch, scope, workspaceId, async (index) => {
    /*
      A newer walk committed while this one was downloading — the console's
      own refresh, typically. Its metadata stands: this run still records the
      bodies it fetched and what is left, but prunes nothing and rewrites no
      entry from the older listing, which could only put back what the newer
      one had already corrected.
    */
    const superseded = index.listedAt !== undefined && index.listedAt > listing.listedAt;
    const drop = async (path: string) => {
      await store.removeBody(scope, workspaceId, "current", path);
      await store.removeBody(scope, workspaceId, "base", path);
      index.entries.delete(path);
      run.pruned += 1;
    };

    // What the server refused to read is an answer about that path, whether or
    // not the listing around it finished.
    for (const path of gone) if (index.entries.has(path)) await drop(path);

    if (complete && !superseded && listing.delta === undefined) {
      for (const path of [...index.entries.keys()]) {
        if (!listed.has(path)) await drop(path);
      }
      if (listing.folders === null) pruneUnoccupiedFolders(index);
    }

    let remaining = 0;
    for (const entry of listed.values()) {
      if (gone.has(entry.path)) continue;
      const local = index.entries.get(entry.path);
      if (superseded) {
        if (kept(entry.path) && (local === undefined || !local.body)) remaining += 1;
        continue;
      }
      if (!isNotePath(entry.path)) {
        // Listed, never downloaded: named so the offline tree matches.
        index.entries.set(entry.path, {
          ...fieldsOf(entry),
          etag: entry.etag ?? "",
          body: false,
          syncedAt: now,
        });
        continue;
      }
      // Online only: listed so the tree is whole offline, never downloaded.
      if (!kept(entry.path)) continue;
      if (local === undefined || !local.body) {
        remaining += 1;
        continue;
      }
      const atVersion =
        entry.etag === undefined
          ? toFetch.includes(entry.path)
          : (local.rawEtag ?? local.etag) === entry.etag;
      if (!atVersion) {
        remaining += 1;
        continue;
      }
      // Confirmed at this version: the visibility fields can change without
      // the version changing (an edit to `privacy.md`), so they are taken
      // from the listing every time.
      index.entries.set(entry.path, {
        ...local,
        ...fieldsOf(entry),
        ...(entry.size !== undefined ? { size: entry.size } : {}),
        syncedAt: now,
      });
    }

    /*
      A body this device no longer keeps — Archive, or a workspace switched to
      online only — goes, whether or not this run's listing named it (a
      catch-up names only what changed). The entry stays, so the tree is whole
      offline. Not while somebody's unsent work is based on it.
    */
    for (const [path, entry] of [...index.entries]) {
      if (!entry.body || !isNotePath(path) || kept(path) || needed(path).size > 0) continue;
      await store.removeBody(scope, workspaceId, "current", path);
      await store.removeBody(scope, workspaceId, "base", path);
      const { base: _base, rawEtag: _rawEtag, ...rest } = entry;
      index.entries.set(path, { ...rest, etag: "", body: false });
      run.pruned += 1;
    }

    // An ancestor nobody's work is based on any more has done its job.
    for (const entry of index.entries.values()) {
      if (entry.base !== undefined && !needed(entry.path).has(entry.base)) {
        await store.removeBody(scope, workspaceId, "base", entry.path);
        delete entry.base;
      }
    }

    /*
      A catch-up names only what changed, so what an earlier run could not
      fetch is counted from the index — and a copy that was short before a
      catch-up stays short until a walk says otherwise: a body left behind at
      an older version is not something the index can see.
    */
    let carried: IncompleteReason | undefined;
    if (listing.delta !== undefined) {
      for (const [path, entry] of index.entries) {
        if (listed.has(path) || gone.has(path)) continue;
        if (isNotePath(path) && kept(path) && !entry.body) remaining += 1;
      }
      // Short only because a download stopped, with the object's marker where it was: this answer named it all again.
      const askedAgain = index.incomplete === "interrupted" && isObjectMarker(index.changes?.privacy);
      if (index.complete === false && !askedAgain) carried = index.incomplete ?? "read-failed";
    }

    run.remaining = remaining;
    run.complete = complete && remaining === 0 && carried === undefined;
    if (!run.complete) run.incomplete = carried ?? incomplete ?? "read-failed";
    index.lastSyncedAt = now;
    index.complete = run.complete;
    index.remaining = remaining;
    index.manifestUsable = manifestUsable;
    if (run.incomplete === undefined) delete index.incomplete;
    else index.incomplete = run.incomplete;
    // Every body asked for was answered: the next catch-up starts after them (`commitListing`).
    if (listing.changes && !stopped && !superseded) takeChanges(index, listing);
    return true;
  });
  if (!reconciled || !deps.mine()) return aborted();
  if (run.fetched > 0) deps.onFetched?.(workspaceId);
  // A download that stopped is asked for again soon, from the same marker, not at the next change.
  if (stopped && incomplete === "interrupted" && listing.delta !== undefined && isObjectMarker(listing.changes?.privacy)) deps.onUnanswered?.(workspaceId);
  return run;
}

/**
 * A folder name is only kept while something on the device is under it: the
 * name of a folder this person lost is not theirs to keep either. For a
 * server that does not list folders; one that does replaces the set outright.
 */
function pruneUnoccupiedFolders(index: MirrorIndex): void {
  for (const folder of [...index.folders.keys()]) {
    if (folder === "") continue;
    const under = `${folder}/`;
    let occupied = false;
    for (const path of index.entries.keys()) {
      if (path.startsWith(under)) {
        occupied = true;
        break;
      }
    }
    if (!occupied) index.folders.delete(folder);
  }
}

/** Move on where the next catch-up starts, with the folders a catch-up to there named. */
function takeChanges(index: MirrorIndex, listing: ContextListing): void {
  if (!listing.changes) return;
  index.changes = listing.changes;
  if (listing.delta === undefined) return;
  for (const folder of listing.delta.goneFolders) index.folders.delete(folder);
  for (const [folder, visibility] of listing.folders ?? []) index.folders.set(folder, visibility);
}

/** Whether the device lacks the body of a listed note at the listed version. */
function bodyBehind(local: MirrorEntry | undefined, entry: ManifestEntry): boolean {
  return local === undefined || !local.body || entry.etag === undefined || (local.rawEtag ?? local.etag) !== entry.etag;
}

function fieldsOf(
  entry: ManifestEntry,
): Pick<MirrorEntry, "path" | "visibility" | "inherited" | "exception" | "readOnly" | "updatedAt"> {
  return {
    path: entry.path,
    visibility: entry.visibility,
    inherited: entry.inherited,
    exception: entry.exception,
    readOnly: entry.readOnly,
    ...(entry.updatedAt !== undefined ? { updatedAt: entry.updatedAt } : {}),
  };
}

/**
 * Sync every context in the list: every context's metadata first, then every
 * context's bodies, one context after another in each pass.
 *
 * Metadata first because it is what the tree is drawn from and it is cheap —
 * one walk per context, no note read — while bodies can take minutes. Walking
 * one context's bodies before the next context's manifest left the second
 * context's tree waiting on the first context's downloads. The list's order
 * is the priority: the caller puts the context somebody has open first.
 *
 * Stops at the first sign of an ended session rather than finishing the
 * others: each would be refused by the store anyway, and every call is a round
 * trip nobody wants any more.
 */
export async function syncAll(
  deps: MirrorSyncDeps,
  targets: readonly { workspaceId: string; tier: VisibilityTier }[],
  onRun?: (run: MirrorRun) => Promise<void> | void,
): Promise<MirrorRun[]> {
  const listings: {
    listing: ContextListing & { pagesListed: number };
    committed: { pruned: number } | null;
  }[] = [];
  const runs: MirrorRun[] = [];
  for (const target of targets) {
    if (!deps.mine()) return runs;
    const listing = await listForSync(deps, target);
    if (listing === null) continue;
    if (listing === "aborted") {
      runs.push(abortedRun(target));
      return runs;
    }
    // Nothing changed: no index to rewrite, no body to ask for.
    if (listing.unchanged === true) {
      deps.onChecked?.(listing.workspaceId);
      continue;
    }
    const committed = listing.pagesListed > 0 ? await commitListing(deps, listing) : null;
    if (committed !== null) {
      if (!deps.mine()) return runs;
      deps.onListed?.(listing.workspaceId);
    }
    listings.push({ listing, committed });
  }
  for (const { listing, committed } of listings) {
    if (!deps.mine()) break;
    const run = await fetchContext(deps, listing, { committed });
    runs.push(run);
    if (run.aborted) break;
    await onRun?.(run);
  }
  return runs;
}
