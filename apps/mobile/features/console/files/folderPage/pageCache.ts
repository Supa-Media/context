/**
 * What a folder page needs before it is drawn, kept and read ahead.
 *
 * Owner, 2026-10-16, from a screen recording of the phone: "the app flickers a
 * lot … make sure before navigating to any page everything in that page is
 * loaded, and we should be preloading the about.md/index.md etc whenever we
 * load a folder." A folder page used to slide in empty and fill itself in
 * three steps — the folder's raw name, then its title and description, then
 * the status circles — and did all three again on the way back, because every
 * read lived in the page's own state and went with it.
 *
 * So the three reads a page is drawn from live here, per source, outside any
 * component:
 *
 *  - the folder's **front note** (`about.md`, `index.md`, …): its title,
 *    status and first paragraph (`loadFront`, one call for many folders);
 *  - the folder's **notes**, subfolders included, and the front notes above
 *    it: the statuses, the counts and the List (`readFolder`);
 *  - the front note's **words**, which the page draws under the title
 *    (`readBody`).
 *
 * A page draws whatever is here at once and reads again behind it, so going
 * back is instant and a changed note still shows. A listing reads its
 * folders' front notes ahead (`preloadFronts`), pressing a folder reads the
 * rest (`preloadFolderPage`), and the phone keeps the page it is on until
 * `folderPageReady` says the next one has all three (`useShownEntry`).
 *
 * Nothing here is a note's body beyond the front note's opening words the
 * page shows anyway, and all of it is in memory only: a reload starts empty.
 */

import { deviceFirst } from "@context/sdk/deviceFirst.js";
import type { DeviceReads } from "../../../offline/deviceQuery";
import { isServerRefusal } from "../browser/errors";
import { projectsFolderNow } from "../jobIcons/jobFoldersNow";
import { isEncryptedNote } from "../../encryption/envelope";
import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import type { FolderListSource, ListNote, ListSource } from "../listBlock/model";
import { ABOUT_NOTE } from "../paths";
import { FRONT_NOTES } from "../../../../../mcp/src/lists/grammar.js";
import type { PanelBody } from "./panel/usePanelBody";
import { appReads } from "./appHost/appReads";
import { forgetTabPages, keepSection, keptSection } from "./pageCacheTab";
import { cancelQueuedFolderReads, isReadCancelled, ReadCancelled, type FolderReadOptions } from "../folderReadQueue";

export interface FolderRead {
  readonly directoryOnly?: boolean;
  readonly notes: readonly ListNote[];
  readonly complete: boolean;
  readonly missing?: readonly string[];
}

interface ReadingEntry {
  promise: Promise<unknown>;
  readonly epoch: number;
  readonly order: number;
  readonly controller: AbortController;
  active: number;
  settled: boolean;
}

interface SourceCache {
  /** A retry must not bring back a refused copy before the server grants access. */
  readonly refusedFolders: Set<string>;
  /** A grant supersedes older refusals. A refusal invalidates front and body reads even after recovery. */
  readonly grantedAt: Map<string, number>;
  readonly refusedAt: Map<string, number>;
  readonly front: Map<string, readonly ListNote[]>;
  readonly folders: Map<string, FolderRead>;
  readonly bodies: Map<string, PanelBody>;
  /** When each body was last kept, on `bodyTick`'s clock: a row tells from it whether a bulk read refreshed its sheet. */
  readonly bodyAt: Map<string, number>;
  readonly reading: Map<string, ReadingEntry>;
  /** The newest read started per key: an older read never writes its answer over it. */
  readonly latest: Map<string, number>;
}

/** Folders and bodies kept per source, at most: a phone walks a few hundred folders at most in a session. */
const MAX_KEPT = 400;

let caches = new WeakMap<FolderListSource, SourceCache>();
/** Bumped by `forgetPageCache`: a read that started before it files nothing. */
let generation = 0;
/** Bumped by every body kept (`rememberBody`, `touchBody`). */
let bodyTick = 0;
const listeners = new Set<() => void>();
let version = 0;

/** Folders and front notes kept for the tab across a reload (`pageCacheTab.ts`): a few pages, not every one. */
const TAB_FOLDERS = 12;
const TAB_FRONTS = 200;

function cacheOf(source: FolderListSource): SourceCache {
  let cache = caches.get(source);
  if (cache === undefined) {
    cache = {
      refusedFolders: new Set(), grantedAt: new Map(), refusedAt: new Map(),
      front: new Map(), folders: new Map(), bodies: new Map(), bodyAt: new Map(), reading: new Map(), latest: new Map(),
    };
    caches.set(source, cache);
    if (source.readBody !== undefined && source.tabKey !== undefined) tabKeys.set(source.readBody, source.tabKey);
    // A reload draws what this tab last read, and reads again behind it.
    if (source.tabKey !== undefined) {
      for (const [folder, read] of keptSection<[string, FolderRead][]>(source.tabKey, "folders") ?? []) cache.folders.set(folder, read);
      for (const [folder, notes] of keptSection<[string, ListNote[]][]>(source.tabKey, "fronts") ?? []) cache.front.set(folder, notes);
    }
  }
  return cache;
}

/** Which kept tab copy a source's `readBody` belongs to: the Areas page keeps its readings there (`areas/useReadings.ts`). */
const tabKeys = new WeakMap<NonNullable<FolderListSource["readBody"]>, string>();

export function tabKeyOfBody(readBody: FolderListSource["readBody"]): string | undefined {
  return readBody === undefined ? undefined : tabKeys.get(readBody);
}

/** The cache for `source`, made only where there is something kept to draw. */
function peek(source: FolderListSource): SourceCache | undefined {
  return caches.get(source) ?? (source.tabKey === undefined ? undefined : cacheOf(source));
}

/** A note's whole text is never kept for the tab: only what a page draws. */
const withoutText = (notes: readonly ListNote[]): ListNote[] =>
  notes.map((note) => {
    if (note.text === undefined) return note;
    const { text: _text, ...rest } = note;
    return rest;
  });

function keepForTab(source: FolderListSource, cache: SourceCache): void {
  if (source.tabKey === undefined) return;
  keepSection(
    source.tabKey,
    "folders",
    [...cache.folders].slice(-TAB_FOLDERS).map(([folder, read]) => [folder, { ...read, notes: withoutText(read.notes) }]),
  );
  keepSection(
    source.tabKey,
    "fronts",
    [...cache.front].slice(-TAB_FRONTS).map(([folder, notes]) => [folder, withoutText(notes)]),
  );
}

function changed(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

/** Something a page draws from landed beside this cache (`projects/indexedLifecycles.ts`): its readers draw again. */
export const rememberedElsewhere = changed;

function keep<V>(map: Map<string, V>, key: string, value: V): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_KEPT) map.delete(map.keys().next().value as string);
}

/**
 * Forget everything: beside every clear of this device's copy (signing out,
 * leaving a workspace), so nothing read under one session is drawn in the next.
 */
export function forgetPageCache(): void {
  cancelQueuedFolderReads();
  caches = new WeakMap();
  appReads.index.forget();
  forgetTabPages();
  generation += 1;
  changed();
}

/** Heard whenever anything lands here; `pageCacheVersion` says which landing a render saw. */
export function subscribePageCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function pageCacheVersion(): number {
  return version;
}

/** Which page's cache is live: bumped by `forgetPageCache`, so a cache kept beside this one (`areas/useReadings`) forgets with it. */
export function pageCacheGeneration(): number {
  return generation;
}

export function cachedFront(source: FolderListSource | undefined, folder: string): readonly ListNote[] | undefined {
  if (source === undefined) return undefined;
  const cache = peek(source);
  if (cache?.refusedFolders.has(folder)) return undefined;
  const own = cache?.front.get(folder);
  if (own !== undefined || cache === undefined || folder === "" || (source.queryNotes && folder === projectsFolderNow())) return own;
  // A folder read above this one already holds its front notes.
  const above = readAbove(cache, folder);
  return above === undefined ? undefined : above.read.notes.filter((note) => parentOf(note.path) === folder && isFrontNote(note.path));
}

/**
 * A folder's notes as last read, or else as a read of a folder above it
 * already holds them. Every folder read is with subfolders, so the Areas
 * folder's read holds each sub-area's notes and the front notes above it:
 * opening a sub-area draws at once and reads again behind it, as a page
 * opened before does (owner, 2026-11-24: "even to sub areas").
 */
export function cachedFolder(source: FolderListSource | undefined, folder: string): FolderRead | undefined {
  if (source === undefined) return undefined;
  const cache = peek(source);
  if (cache === undefined || cache.refusedFolders.has(folder)) return undefined;
  const own = cache.folders.get(folder);
  if (own !== undefined || folder === "" || (source.queryNotes && folder === projectsFolderNow())) return own;
  const above = readAbove(cache, folder);
  return above === undefined ? undefined : within(above.read, folder);
}

function readAbove(cache: SourceCache, folder: string): { folder: string; read: FolderRead } | undefined {
  for (const at of ancestorsOf(folder)) {
    const read = cache.folders.get(at);
    if (read?.directoryOnly) return undefined;
    if (read !== undefined) return { folder: at, read };
  }
  return undefined;
}

function isFrontNote(path: string): boolean {
  return FRONT_NOTES.includes(path.slice(path.lastIndexOf("/") + 1));
}

/** Kept per read, so a page drawing from it is handed the same notes every render. */
const narrowed = new WeakMap<FolderRead, Map<string, FolderRead>>();

/** What `readFolder(folder)` would answer, from a read of a folder above it: its notes, and the front notes above. */
function within(read: FolderRead, folder: string): FolderRead {
  let kept = narrowed.get(read);
  if (kept === undefined) {
    kept = new Map();
    narrowed.set(read, kept);
  }
  const done = kept.get(folder);
  if (done !== undefined) return done;
  const under = `${folder}/`;
  const holds = (path: string) => {
    if (path.startsWith(under)) return true;
    const parent = parentOf(path);
    return (parent === "" || folder.startsWith(`${parent}/`)) && isFrontNote(path);
  };
  const missing = read.missing?.filter(holds);
  const result: FolderRead = {
    notes: read.notes.filter((note) => holds(note.path)),
    complete: read.complete || (missing !== undefined && missing.length === 0),
    ...(missing === undefined ? {} : { missing }),
  };
  kept.set(folder, result);
  return result;
}

export function cachedBody(source: FolderListSource | undefined, path: string): PanelBody | undefined {
  return source === undefined ? undefined : peek(source)?.bodies.get(path);
}

export function rememberFolder(source: FolderListSource, folder: string, read: FolderRead): void {
  const cache = cacheOf(source);
  if (cache.refusedFolders.has(folder)) return;
  keep(cache.folders, folder, read);
  keepForTab(source, cache);
  changed();
}

export function rememberFront(source: FolderListSource, folder: string, notes: readonly ListNote[]): void {
  const cache = cacheOf(source);
  if (cache.refusedFolders.has(folder)) return;
  keep(cache.front, folder, notes);
  keepForTab(source, cache);
  changed();
}

export function rememberBody(source: FolderListSource, path: string, body: PanelBody): void {
  const cache = cacheOf(source);
  if (isFrontNote(path) && cache.refusedFolders.has(parentOf(path))) return;
  keep(cache.bodies, path, body);
  keep(cache.bodyAt, path, (bodyTick += 1));
  changed();
}

/** Drop a kept body, without drawing anything new: whoever draws it has it from elsewhere now. */
function forgetBody(source: FolderListSource, path: string): void {
  const cache = cacheOf(source);
  cache.bodies.delete(path);
  cache.bodyAt.delete(path);
}

/** Say a kept body is still current (a whole listing named it as missing again), without drawing anything new. */
function touchBody(source: FolderListSource, path: string): void {
  keep(cacheOf(source).bodyAt, path, (bodyTick += 1));
}

/** The body clock now: a body kept after this moment has a `bodyKeptAt` above it. */
export function bodyClock(): number {
  return bodyTick;
}

/** When `path`'s body was last kept for `source`, on `bodyClock`'s clock; 0 if never. */
export function bodyKeptAt(source: FolderListSource | undefined, path: string): number {
  return source === undefined ? 0 : (peek(source)?.bodyAt.get(path) ?? 0);
}

/**
 * Every folder read in flight for `source`, settled. A page re-reads its folder at once on a change, and that one bulk
 * read brings every row's lifecycle sheet (`rememberLifecycles`), so a row waits for it rather than reading its own
 * (SUPA-203, 2026-12-23: a Projects page's rows each read their sheet by name on every change, about 150 at once).
 */
export async function folderReadsSettled(source: FolderListSource): Promise<void> {
  const going = [...cacheOf(source).reading].filter(([key]) => key.startsWith("folder\u0000")).map(([, read]) => read.promise);
  if (going.length > 0) await Promise.allSettled(going);
}

let readOrder = 0;

/** One read at a time per key: a page and the press that preloaded it share it. */
function once<T>(
  source: FolderListSource,
  key: string,
  run: (current: () => boolean, signal: AbortSignal) => Promise<T>,
  fresh = false,
  options?: FolderReadOptions,
): Promise<T> {
  const cache = cacheOf(source);
  const epoch = source.changeEpoch?.() ?? 0;
  const detach = (target: ReadingEntry) => {
    if (cache.reading.get(key) === target) cache.reading.delete(key);
  };
  const going = cache.reading.get(key);
  // A fresh read (something changed) answers with a read that started at this change or later, and never with one
  // from before it. Two callers reacting to the same change share one read. A read whose callers have all gone is
  // never joined: its underlying request may ignore the abort and stay pending, and no new caller should inherit
  // its cancellation or its answer from before it was abandoned.
  if (
    going !== undefined
    && going.active > 0
    && !going.controller.signal.aborted
    && (!fresh || (source.changeEpoch !== undefined && going.epoch >= epoch))
  ) {
    return waitFor<T>(going, options?.signal, () => detach(going));
  }
  if (options?.signal?.aborted === true) return Promise.reject(new ReadCancelled());
  const order = (readOrder += 1);
  cache.latest.set(key, order);
  const started = generation;
  const controller = new AbortController();
  const current = () => !controller.signal.aborted && generation === started && cache.latest.get(key) === order;
  const entry: ReadingEntry = { promise: Promise.resolve(), epoch, order, controller, active: 0, settled: false };
  let startedRead: Promise<T>;
  try {
    startedRead = run(current, controller.signal);
  } catch (error) {
    startedRead = Promise.reject(error);
  }
  const promise = startedRead.finally(() => {
    entry.settled = true;
    if (cache.reading.get(key) === entry) cache.reading.delete(key);
  });
  // A read all of whose callers have gone away must not become an unhandled rejection.
  promise.catch(() => {});
  entry.promise = promise as Promise<unknown>;
  cache.reading.set(key, entry);
  return waitFor<T>(entry, options?.signal, () => detach(entry));
}

/** Wait for `entry`, aborting the shared read only when its last caller has gone. */
function waitFor<T>(entry: ReadingEntry, signal?: AbortSignal, onAbandon?: () => void): Promise<T> {
  if (signal?.aborted === true) {
    if (entry.active === 0 && !entry.settled) {
      entry.controller.abort();
      onAbandon?.();
    }
    return Promise.reject(new ReadCancelled());
  }
  return new Promise<T>((resolve, reject) => {
    entry.active += 1;
    let done = false;
    const onAbort = () => {
      if (done) return;
      done = true;
      entry.active = Math.max(0, entry.active - 1);
      if (signal !== undefined) signal.removeEventListener("abort", onAbort);
      if (entry.active === 0 && !entry.settled) {
        entry.controller.abort();
        // A read with no callers left is no longer joinable, even while its abandoned request stays pending.
        onAbandon?.();
      }
      reject(new ReadCancelled());
    };
    const finish = () => {
      if (done) return;
      done = true;
      entry.active = Math.max(0, entry.active - 1);
      if (signal !== undefined) signal.removeEventListener("abort", onAbort);
    };
    if (signal !== undefined) signal.addEventListener("abort", onAbort, { once: true });
    (entry.promise as Promise<T>).then(
      (value) => {
        if (done) return;
        finish();
        resolve(value);
      },
      (error) => {
        if (done) return;
        finish();
        reject(error);
      },
    );
  });
}

/** Every folder above `folder`, nearest first, and the workspace root last. */
export function ancestorsOf(folder: string): string[] {
  if (folder === "") return [];
  const out: string[] = [];
  let at = folder;
  while (at.includes("/")) {
    at = at.slice(0, at.lastIndexOf("/"));
    out.push(at);
  }
  out.push("");
  return out;
}

/**
 * How deep a folder page reads (Dev2, 2026-12-16: "loading a page shouldn't need to load any more data than is in that
 * folder"): its own notes, its subfolders' notes (a row's progress counts them), and their subfolders' front notes.
 * Never the subtree: on @supa the Projects page read every note in every project, a page at a time.
 */
export const PAGE_DEPTH = 2;
const directoryLoads = new WeakMap<FolderListSource, object>();

// The Work reader reports errors before a cancelled queue waiter can hide them.
// Ordinary sources ignore the optional callback and reject their promise.
type FrontReader = (
  folders: readonly string[], options: FolderReadOptions, onFailure: (error: unknown) => void,
) => Promise<readonly ListNote[]>;

function refused(error: unknown): boolean {
  return !isReadCancelled(error) &&
    (isServerRefusal(error) || (error instanceof Error && error.message === "folder_query_refused"));
}

function refuseDirectory(source: FolderListSource, cache: SourceCache, folder: string, started: number): void {
  if (caches.get(source) !== cache || (cache.grantedAt.get(folder) ?? 0) > started ||
      (cache.refusedAt.get(folder) ?? 0) >= started) return;
  cache.refusedFolders.add(folder);
  cache.refusedAt.set(folder, started);
  cache.folders.delete(folder);
  cache.front.delete(folder);
  for (const name of FRONT_NOTES) forgetBody(source, `${folder}/${name}`);
  keepForTab(source, cache);
  changed();
}

/**
 * The folder's notes two levels down (`PAGE_DEPTH`), and the front notes of every folder
 * above it, since a status list is inherited (`statuses.ts`). Where the source
 * reads front notes by name the folders above cost one call; elsewhere each is
 * loaded without its subfolders.
 * Rejects with `ReadCancelled` when cancelled or superseded, never as an empty folder.
 */
export function readFolder(source: FolderListSource & { onDevice?: DeviceReads }, folder: string, fresh = false, options?: FolderReadOptions): Promise<FolderRead> {
  return once(source, `folder\u0000${folder}`, async (current, signal) => {
    const pass = (priority: FolderReadOptions["priority"] = options?.priority ?? "page"): FolderReadOptions => ({
      priority,
      signal,
      ...(options?.epoch === undefined ? {} : { epoch: options.epoch }),
    });
    const marker = folder && folder === projectsFolderNow() && source.queryNotes ? {} : undefined;
    const stillCurrent = () => current() && (!marker || directoryLoads.get(source) === marker);
    if (marker) {
      const cache = cacheOf(source);
      directoryLoads.set(source, marker);
      const folders = [folder, ...ancestorsOf(folder)];
      const directory = (rows: readonly ListNote[], fronts: readonly ListNote[]): FolderRead => {
        // A root README can occur in both results. Keep its full status
        // definitions and the identity returned by the directory query.
        const byPath = new Map<string, ListNote>(rows.map(row => [row.path, row]));
        for (const note of fronts) {
          const row = byPath.get(note.path);
          if (row && note.noteId && row.noteId !== note.noteId) throw new Error("retry_query");
          byPath.set(note.path, row ? { ...note, noteId: row.noteId } : note);
        }
        return { notes: [...byPath.values()], complete: true, directoryOnly: true };
      };
      const started = readOrder;
      const drop = () => refuseDirectory(source, cache, folder, started);
      // An abandoned queue job or an earlier transport error in the other read
      // can hide the denial from the combined promise. Observe each read here.
      const observe = (error: unknown) => { if (refused(error)) drop(); };
      const checkRefusal = (error: unknown): never => {
        observe(error);
        throw error;
      };
      const server = async () => {
        // The first Projects read can require a web chunk the device has never cached.
        if (source.isOffline?.()) throw new Error("offline");
        // Never publish individual pages or count a partial result. A directory
        // has one level only and cannot stand in for its children's listings.
        const query = (querySignal: AbortSignal) => appReads.readDirectory(input => source.queryNotes!(input, querySignal), folder).catch(checkRefusal);
        const rowsPromise = source.readQueue === undefined
          ? query(signal)
          : source.readQueue.run(
              `query:${folder}`,
              { priority: options?.priority ?? "page", epoch: source.changeEpoch?.() ?? 0, signal },
              (jobSignal) => query(jobSignal),
            );
        const loadFront: FrontReader | undefined = source.loadFront;
        const [rows, fronts] = await Promise.all([
          rowsPromise,
          loadFront?.(folders, pass(), observe).catch(checkRefusal) ?? [],
        ]);
        return directory(rows, fronts);
      };
      const onDevice = source.onDevice;
      const device = async () => {
        if (!onDevice || cache.refusedFolders.has(folder) || cache.folders.has(folder) || !stillCurrent()) return null;
        const [rows, fronts] = await Promise.all([
          appReads.readDirectory(async input => {
            const page = await onDevice.queryNotes(input);
            if (!page) throw new Error("note_query_unavailable");
            return page;
          }, folder),
          onDevice.loadFront(folders),
        ]);
        return fronts === null ? null : directory(rows, fronts);
      };
      let shown: FolderRead | undefined;
      const abandon = () => {
        if (!shown || caches.get(source) !== cache || cache.folders.get(folder) !== shown) return;
        cache.folders.delete(folder);
        keepForTab(source, cache);
        changed();
      };
      try {
        const read = await deviceFirst({
          device, server, signal, refused, drop,
          show: (preview) => {
            if (!stillCurrent() || cache.refusedFolders.has(folder) || cache.folders.has(folder)) return;
            shown = preview;
            signal.addEventListener("abort", abandon, { once: true });
            rememberFolder(source, folder, preview);
          },
        });
        if ((cache.refusedAt.get(folder) ?? 0) > started) throw new ReadCancelled();
        if (stillCurrent()) {
          cache.grantedAt.set(folder, started);
          cache.refusedFolders.delete(folder);
          rememberFolder(source, folder, read);
        }
        return read;
      } catch (error) {
        if (isReadCancelled(error)) throw error;
        // The device mirror is still the offline reader. No widening a
        // rejected or incomplete SDK query into an unfiltered folder read.
        if (cache.refusedFolders.has(folder) || !(error instanceof Error && error.message === "offline")) throw error;
      } finally {
        signal.removeEventListener("abort", abandon);
      }
    }
    const folders = ancestorsOf(folder);
    const above: Promise<readonly (readonly ListNote[])[]> =
      source.loadFront !== undefined
        ? source.loadFront(folders, pass()).then((notes) => [notes])
        : Promise.all(folders.map((at) => source.load(at, false, undefined, pass()).then((each) => each?.notes ?? [])));
    const [result, aboveNotes] = await Promise.all([source.load(folder, true, PAGE_DEPTH, pass()), above]);
    if (result === null) return { notes: [], complete: false };
    // Only the front notes above matter, and a note is never listed twice.
    const byPath = new Map(result.notes.map((note) => [note.path, note]));
    for (const each of aboveNotes) for (const note of each) if (!byPath.has(note.path)) byPath.set(note.path, note);
    const read: FolderRead = {
      notes: [...byPath.values()],
      complete: result.complete,
      ...(result.missing === undefined ? {} : { missing: result.missing }),
    };
    if (stillCurrent()) {
      rememberFolder(source, folder, read);
      if (result.sheets !== undefined) rememberLifecycles(source, folder, result.notes, result.sheets, result.complete);
      rememberAboutWords(source, result.notes);
    }
    return read;
  }, fresh, options);
}

/**
 * The about words a level listing carried (`folderNotesRoute.js` `words`), kept as the bodies a page draws under its
 * title, so opening the folder or one of its subfolders reads none of them by name (Dev, 2026-12-21: one call per
 * page). An about the listing carried no words for is read by name as before.
 */
function rememberAboutWords(source: FolderListSource, notes: readonly ListNote[]): void {
  for (const note of notes) {
    if (note.text === undefined || !note.path.endsWith(`/${ABOUT_NOTE}`)) continue;
    rememberBody(source, note.path, isEncryptedNote(note.text) ? { kind: "locked" } : { kind: "text", text: note.text });
  }
}

/**
 * A level listing's lifecycle sheets, kept as the bodies each row would read (`projects/useNearestLifecycle.ts`), so no
 * row asks for its own (Dev2, 2026-12-16: "I feel like should be able to just do one bulk read operation"). A whole
 * listing also says which rows have none: the folder's own sheet and each row's (a subfolder's `lifecycle.csv`, a
 * note's `<name>.lifecycle.csv`) not named is kept as missing. A sheet the gateway could not read is left to be read,
 * and one the project index tells of (`indexed`) is left to the index.
 */
function rememberLifecycles(
  source: FolderListSource,
  folder: string,
  notes: readonly ListNote[],
  sheets: NonNullable<ListSource["sheets"]>,
  complete: boolean,
): void {
  const named = new Set<string>();
  const etags = new Map<string, string>();
  for (const sheet of sheets) {
    named.add(sheet.path);
    // The project index tells of it: an older copy here would be read again by name at every change (`useNearestLifecycle.ts`).
    if (sheet.indexed === true) forgetBody(source, sheet.path);
    if (sheet.indexed === true && sheet.etag !== undefined) etags.set(sheet.path, sheet.etag);
    if (sheet.text === null) continue;
    rememberBody(source, sheet.path, isEncryptedNote(sheet.text) ? { kind: "locked" } : { kind: "text", text: sheet.text });
  }
  if (etags.size > 0) appReads.index.named(source, etags);
  if (!complete) return;
  const prefix = folder === "" ? "" : `${folder}/`;
  const expected = new Set<string>();
  if (folder !== "") expected.add(`${prefix}${LIFECYCLE_SHEET}`);
  for (const note of notes) {
    if (!note.path.startsWith(prefix)) continue;
    const rest = note.path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash === -1) expected.add(`${prefix}${withoutTextExtension(rest)}.${LIFECYCLE_SHEET}`);
    else expected.add(`${prefix}${rest.slice(0, slash)}/${LIFECYCLE_SHEET}`);
  }
  for (const path of expected) {
    if (named.has(path)) continue;
    const kept = cachedBody(source, path);
    if (kept === undefined) rememberBody(source, path, { kind: "missing" });
    // Still missing: this listing answered it again, so its row does not ask by name (SUPA-203).
    else if (kept.kind === "missing") touchBody(source, path);
  }
}

/** A project's lifecycle sheet's name (`projects/lifecycle.ts` `LIFECYCLE_FILE`). */
const LIFECYCLE_SHEET = "lifecycle.csv";

function parentOf(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}

/**
 * The front notes of `folders`, in one call, filed under each folder — an
 * empty list for a folder that has none, which is an answer too. Then the
 * words of each front note, which the page draws under its title.
 */
export function readFronts(source: FolderListSource, folders: readonly string[], fresh = false, options?: FolderReadOptions): Promise<void> {
  const loadFront: FrontReader | undefined = source.loadFront;
  const cache = cacheOf(source);
  const wanted = [...new Set(folders.filter((folder) => folder !== "" && !cache.refusedFolders.has(folder)))];
  if (loadFront === undefined || wanted.length === 0) return Promise.resolve();
  const stamps = wanted.map(folder => cache.refusedAt.get(folder) ?? 0);
  const result = once(source, `front\u0000${JSON.stringify([wanted, stamps])}`, async (current, signal) => {
    const pass: FolderReadOptions = {
      priority: options?.priority ?? "page",
      signal,
      ...(options?.epoch === undefined ? {} : { epoch: options.epoch }),
    };
    const started = readOrder;
    const directory = projectsFolderNow();
    const observe = (error: unknown) => {
      if (directory && source.queryNotes && wanted.includes(directory) && refused(error)) {
        refuseDirectory(source, cache, directory, started);
      }
    };
    const notes = await loadFront(wanted, pass, observe).catch((error: unknown) => {
      observe(error);
      throw error;
    });
    if (!current()) return;
    const allowed = wanted.filter((folder, i) => (cache.refusedAt.get(folder) ?? 0) === stamps[i]);
    if (allowed.length === 0) return;
    const byFolder = new Map<string, ListNote[]>(allowed.map((folder) => [folder, []]));
    for (const note of notes) byFolder.get(parentOf(note.path))?.push(note);
    for (const [folder, front] of byFolder) keep(cache.front, folder, front);
    keepForTab(source, cache);
    changed();
    await Promise.all(
      [...byFolder].map(([folder, front]) => {
        const about = aboutOf(folder, front);
        if (about === null) return null;
        // Read with the listing already, where the source could (`ListNote.text`).
        const text = front.find((each) => each.path === about)?.text;
        if (text !== undefined) {
          rememberBody(source, about, isEncryptedNote(text) ? { kind: "locked" } : { kind: "text", text });
          return null;
        }
        return readAbout(source, about, fresh, pass);
      }),
    );
  }, fresh, options);
  // Cancellation is not "no front notes": callers can tell a stopped read from an answer.
  return result.then(() => undefined);
}

/** The about note a page draws its words from (`aboutNoteName`), or null where the folder has none. */
export function aboutOf(folder: string, front: readonly ListNote[]): string | null {
  if (folder === "") return null;
  const path = `${folder}/${ABOUT_NOTE}`;
  return front.some((note) => note.path === path) ? path : null;
}

/**
 * A front note's words, read once and kept; read again with `fresh`.
 * Rejects with `ReadCancelled` when cancelled or superseded, never as a loading or missing body.
 */
export function readAbout(source: FolderListSource, path: string, fresh = false, options?: FolderReadOptions): Promise<PanelBody> {
  const readBody = source.readBody;
  if (readBody === undefined) return Promise.resolve({ kind: "none" });
  const cache = cacheOf(source);
  const folder = parentOf(path);
  if (cache.refusedFolders.has(folder)) return Promise.resolve({ kind: "none" });
  const stamp = cache.refusedAt.get(folder);
  const kept = cachedBody(source, path);
  if (kept !== undefined && !fresh) return Promise.resolve(kept);
  return once(source, `body\u0000${path}\u0000${stamp ?? 0}`, async (current, signal) => {
    const pass: FolderReadOptions = {
      priority: options?.priority ?? "page",
      signal,
      ...(options?.epoch === undefined ? {} : { epoch: options.epoch }),
    };
    const body = await readBody(path, pass)
      .then((found): PanelBody => {
        if (signal.aborted) throw new ReadCancelled();
        if (found === null) return { kind: "missing" };
        // Said by the source, or by the text itself: an envelope is never drawn as words.
        if (found.encrypted || isEncryptedNote(found.text)) return { kind: "locked" };
        return { kind: "text", text: found.text };
      })
      .catch((error: unknown): PanelBody => {
        if (isReadCancelled(error)) throw error;
        // A cancelled read is never "missing": cache nothing and never replace a body already shown.
        if (signal.aborted) throw new ReadCancelled();
        return { kind: "missing" };
      });
    if (signal.aborted) throw new ReadCancelled();
    if (cache.refusedAt.get(folder) !== stamp) return { kind: "none" } as const;
    if (current()) rememberBody(source, path, body);
    return body;
  }, fresh, options);
}

/** Read the front notes of folders a listing shows, so opening one draws its title and words at once. */
export function preloadFronts(source: FolderListSource | undefined, folders: readonly string[], options?: FolderReadOptions): void {
  if (source === undefined) return;
  const unknown = folders.filter((folder) => folder !== "" && cachedFront(source, folder) === undefined);
  if (unknown.length === 0) return;
  void readFronts(source, unknown, false, options ?? { priority: "readAhead" }).catch(() => {});
}

/** Everything a folder's page is drawn from, read ahead of opening it (a press on its row). */
export function preloadFolderPage(source: FolderListSource | undefined, folder: string, options?: FolderReadOptions): void {
  if (source === undefined) return;
  const pass = options ?? { priority: "readAhead" as const };
  if (cachedFront(source, folder) === undefined) void readFronts(source, [folder], false, pass).catch(() => {});
  if (cachedFolder(source, folder) === undefined) void readFolder(source, folder, false, pass).catch(() => {});
}

/**
 * Whether a folder's page can be drawn whole: its front note, its notes and
 * the front note's words are all here. The workspace root's page is Home,
 * which reads none of these.
 */
export function folderPageReady(source: FolderListSource | undefined, folder: string): boolean {
  if (source === undefined || folder === "") return true;
  if (cachedFolder(source, folder) === undefined) return false;
  // A source that cannot read front notes by name draws the title from the folder's notes.
  if (source.loadFront === undefined) return true;
  const front = cachedFront(source, folder);
  if (front === undefined) return false;
  if (source.readBody === undefined) return true;
  const about = aboutOf(folder, front);
  return about === null || cachedBody(source, about) !== undefined;
}
