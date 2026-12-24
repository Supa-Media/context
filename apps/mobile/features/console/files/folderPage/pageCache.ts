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
 * page shows anyway. What outlives a reload is the tab's own copy (`pageCacheTab.ts`) and, with `app.browser-copy`
 * on, the pages a person opened (`savedPage.ts`). Both are marked `saved` here until the server answers again.
 */

import { isEncryptedNote } from "../../encryption/envelope";
import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import type { FolderListSource, ListNote, ListSource } from "../listBlock/model";
import { ABOUT_NOTE } from "../paths";
import { isServerRefusal } from "../browser/errors";
import { FRONT_NOTES } from "../../../../../mcp/src/lists/grammar.js";
import type { FileEntry } from "../types";
import type { PanelBody } from "./panel/usePanelBody";
import { forgetPageCopies } from "../../../offline/pageCopies";
import { forgetAllIndexed, forgetIndexedSource, restoreIndexed } from "./projects/indexedLifecycles";
import { forgetTabKey, forgetTabPages, keepSection, keptSection } from "./pageCacheTab";
import { baseOf } from "./sourceBase";

export interface FolderRead {
  readonly notes: readonly ListNote[];
  readonly complete: boolean;
  readonly missing?: readonly string[];
}

interface SourceCache {
  readonly front: Map<string, readonly ListNote[]>;
  readonly folders: Map<string, FolderRead>;
  readonly bodies: Map<string, PanelBody>;
  /** When each body was last kept, on `bodyTick`'s clock: a row tells from it whether a bulk read refreshed its sheet. */
  readonly bodyAt: Map<string, number>;
  readonly reading: Map<string, Promise<unknown>>;
  /** What came from a saved copy and no server read has replaced yet, by `savedMark`: drawn, never written over. */
  readonly saved: Set<string>;
  /** Words a read could not finish for, kept as missing: a saved copy that arrives after the failure still draws. */
  readonly unread: Set<string>;
  /** The projects kept outside the Projects folder, as last read (`projects/useOutsideProjects.ts`). */
  outside?: readonly ListNote[];
  /** Each opened folder's rows as its listing had them, for a page whose listing has not landed (`savedPage.ts`). */
  readonly rows: Map<string, readonly FileEntry[]>;
}

const savedMark = (kind: "front" | "folder" | "body", at: string) => `${kind}\u0000${at}`;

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

function cacheOf(from: FolderListSource): SourceCache {
  const source = baseOf(from);
  let cache = caches.get(source);
  if (cache === undefined) {
    cache = { front: new Map(), folders: new Map(), bodies: new Map(), bodyAt: new Map(), reading: new Map(), saved: new Set(), unread: new Set(), rows: new Map() };
    caches.set(source, cache);
    if (source.readBody !== undefined && source.tabKey !== undefined) tabKeys.set(source.readBody, source.tabKey);
    // A reload draws what this tab last read, and reads again behind it.
    if (source.tabKey !== undefined) {
      for (const [folder, read] of keptSection<[string, FolderRead][]>(source.tabKey, "folders") ?? []) {
        cache.folders.set(folder, read);
        cache.saved.add(savedMark("folder", folder));
      }
      for (const [folder, notes] of keptSection<[string, ListNote[]][]>(source.tabKey, "fronts") ?? []) {
        cache.front.set(folder, notes);
        cache.saved.add(savedMark("front", folder));
      }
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
  return caches.get(baseOf(source)) ?? (source.tabKey === undefined ? undefined : cacheOf(source));
}

/** A note's whole text is never kept for the tab: only what a page draws. */
export const withoutText = (notes: readonly ListNote[]): ListNote[] =>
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
  caches = new WeakMap();
  forgetAllIndexed();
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
  const own = cache?.front.get(folder);
  if (own !== undefined || cache === undefined || folder === "") return own;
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
  if (cache === undefined) return undefined;
  const own = cache.folders.get(folder);
  if (own !== undefined || folder === "") return own;
  const above = readAbove(cache, folder);
  return above === undefined ? undefined : within(above.read, folder);
}

function readAbove(cache: SourceCache, folder: string): { folder: string; read: FolderRead } | undefined {
  for (const at of ancestorsOf(folder)) {
    const read = cache.folders.get(at);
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
  keep(cache.folders, folder, read);
  cache.saved.delete(savedMark("folder", folder));
  keepForTab(source, cache);
  changed();
}

export function rememberFront(source: FolderListSource, folder: string, notes: readonly ListNote[]): void {
  const cache = cacheOf(source);
  keep(cache.front, folder, notes);
  cache.saved.delete(savedMark("front", folder));
  keepForTab(source, cache);
  changed();
}

export function rememberBody(source: FolderListSource, path: string, body: PanelBody): void {
  const cache = cacheOf(source);
  keep(cache.bodies, path, body);
  keep(cache.bodyAt, path, (bodyTick += 1));
  cache.saved.delete(savedMark("body", path));
  cache.unread.delete(path);
  changed();
}

/** Say a kept body is still current (a whole listing named it as missing again), without drawing anything new. */
function touchBody(source: FolderListSource, path: string): void {
  const cache = cacheOf(source);
  keep(cache.bodyAt, path, (bodyTick += 1));
  cache.saved.delete(savedMark("body", path));
}

/** Whether these words came from a saved copy and have not been read again. */
export function bodyIsSaved(source: FolderListSource | undefined, path: string): boolean {
  return source !== undefined && peek(source)?.saved.has(savedMark("body", path)) === true;
}

/** Whether what `cachedFolder` answers for `folder` came from a saved copy and has not been read again. */
export function folderIsSaved(source: FolderListSource | undefined, folder: string): boolean {
  const cache = source === undefined ? undefined : peek(source);
  if (cache === undefined) return false;
  if (cache.folders.has(folder) || folder === "") return cache.saved.has(savedMark("folder", folder));
  const above = readAbove(cache, folder);
  return above !== undefined && cache.saved.has(savedMark("folder", above.folder));
}

/** The projects outside the Projects folder, as last read or as a saved page held them. */
export function cachedOutside(source: FolderListSource | undefined): readonly ListNote[] | undefined {
  return source === undefined ? undefined : peek(source)?.outside;
}

export function rememberOutside(source: FolderListSource, notes: readonly ListNote[]): void {
  cacheOf(source).outside = notes;
}

export function cachedRows(source: FolderListSource | undefined, folder: string): readonly FileEntry[] | undefined {
  return source === undefined ? undefined : peek(source)?.rows.get(folder);
}

export function rememberRows(source: FolderListSource, folder: string, rows: readonly FileEntry[]): void {
  keep(cacheOf(source).rows, folder, rows);
}

/** What one opened page is drawn from, as `savedPage.ts` keeps it. */
export interface PageParts {
  readonly read: FolderRead;
  readonly front?: readonly ListNote[];
  readonly bodies: readonly (readonly [string, PanelBody])[];
  readonly outside?: readonly ListNote[];
  readonly rows?: readonly FileEntry[];
}

/** An opened page's parts, or null while any of it is still a saved copy: only what the server said is ever kept. */
export function pageParts(source: FolderListSource, folder: string): PageParts | null {
  const cache = peek(source);
  const read = cache?.folders.get(folder);
  if (cache === undefined || read === undefined || cache.saved.has(savedMark("folder", folder))) return null;
  const about = `${folder}/${ABOUT_NOTE}`;
  const bodies = [...cache.bodies].filter(
    ([path]) => path === about || (path.startsWith(`${folder}/`) && path.endsWith(LIFECYCLE_SHEET)),
  );
  const rows = cache.rows.get(folder);
  if (bodies.some(([path]) => cache.saved.has(savedMark("body", path)))) return null;
  const front = cache.saved.has(savedMark("front", folder)) ? undefined : cache.front.get(folder);
  return {
    read: { ...read, notes: withoutText(read.notes) },
    ...(front === undefined ? {} : { front: withoutText(front) }),
    bodies,
    ...(cache.outside === undefined ? {} : { outside: withoutText(cache.outside) }),
    ...(rows === undefined ? {} : { rows }),
  };
}

/** Lay a saved page's parts in, marked saved, wherever nothing has been read yet. True if the page is drawn from it. */
export function restoreParts(source: FolderListSource, folder: string, parts: PageParts): boolean {
  const cache = cacheOf(source);
  const lay = <V>(kind: "front" | "folder" | "body", map: Map<string, V>, at: string, value: V): boolean => {
    if (map.has(at)) return false;
    keep(map, at, value);
    cache.saved.add(savedMark(kind, at));
    return true;
  };
  const drawn = cachedFolder(source, folder) === undefined && lay("folder", cache.folders, folder, parts.read);
  // Beside a page the server already answered, the copy's other parts are older than what is on its way.
  if (!drawn && !folderIsSaved(source, folder)) return false;
  if (parts.front !== undefined) lay("front", cache.front, folder, parts.front);
  for (const path of cache.unread) cache.bodies.delete(path);
  cache.unread.clear();
  for (const [path, body] of parts.bodies) lay("body", cache.bodies, path, body);
  if (parts.rows !== undefined && !cache.rows.has(folder)) keep(cache.rows, folder, parts.rows);
  if (cache.outside === undefined && parts.outside !== undefined) {
    cache.outside = parts.outside;
    restoreIndexed(source, parts.outside);
  }
  changed();
  return drawn;
}

/**
 * The server refused this reader: nothing read before the refusal is drawn from here again. The whole source rather
 * than the one folder, since a read of a folder above it holds the same notes.
 */
export function forgetSourcePages(source: FolderListSource): void {
  const cache = cacheOf(source);
  cache.front.clear();
  cache.folders.clear();
  cache.bodies.clear();
  cache.bodyAt.clear();
  cache.saved.clear();
  cache.rows.clear();
  cache.unread.clear();
  delete cache.outside;
  forgetIndexedSource(source);
  if (source.tabKey !== undefined) forgetTabKey(source.tabKey);
  changed();
}

/** The browser's copies of every page of `source`'s workspace (`<clearance>:<workspaceId>`) go, at every clearance. */
function forgetCopiesOf(source: FolderListSource): void {
  const at = source.tabKey?.indexOf(":") ?? -1;
  if (source.tabKey === undefined || at < 1) return;
  const workspaceId = source.tabKey.slice(at + 1);
  void forgetPageCopies((each) => each === workspaceId).catch(() => {});
}

/**
 * `run`, and where the server refuses the reader, every page kept for the workspace goes, here and in the browser.
 * Here in the read itself, so it holds whoever asked and whether or not they still wait: a page left before its
 * refusal landed kept its copy, and the next open drew the refused words (check of #1463, 2026-12-24).
 */
async function orForget<T>(source: FolderListSource, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isServerRefusal(error)) {
      forgetSourcePages(source);
      forgetCopiesOf(source);
    }
    throw error;
  }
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
  const going = [...cacheOf(source).reading].filter(([key]) => key.startsWith("folder\u0000")).map(([, read]) => read);
  if (going.length > 0) await Promise.allSettled(going);
}

/**
 * Whether the device holds every note this page draws. The read is of the
 * folder's parent, with subfolders — for `1-projects` that is the whole
 * workspace — so the read's own `complete` was false while any note anywhere
 * lacked a body: two hundred saved sessions in `0-inbox/` kept "This device
 * is still fetching some notes" under the Projects List for good. Only this
 * folder's notes, and the front notes above it, decide it.
 */
export function holdsFolder(result: ListSource, folder: string): boolean {
  if (result.complete) return true;
  if (result.missing === undefined) return false;
  const under = folder === "" ? "" : `${folder}/`;
  return !result.missing.some((path) => {
    if (path.startsWith(under)) return true;
    const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    return parent === "" || folder.startsWith(`${parent}/`);
  });
}

/** One read at a time per key: a page and the press that preloaded it share it. */
function once<T>(source: FolderListSource, key: string, run: () => Promise<T>, fresh = false): Promise<T> {
  const reading = cacheOf(source).reading;
  const going = reading.get(key);
  // A fresh read (something changed) never answers with one that started before the change.
  if (going !== undefined && !fresh) return going as Promise<T>;
  const started = run().finally(() => {
    if (reading.get(key) === started) reading.delete(key);
  });
  reading.set(key, started);
  return started;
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

/**
 * The folder's notes two levels down (`PAGE_DEPTH`), and the front notes of every folder
 * above it, since a status list is inherited (`statuses.ts`). Where the source
 * reads front notes by name the folders above cost one call; elsewhere each is
 * loaded without its subfolders.
 */
export function readFolder(source: FolderListSource, folder: string, fresh = false): Promise<FolderRead> {
  return once(source, `folder\u0000${folder}`, () => orForget(source, async () => {
    const started = generation;
    const folders = ancestorsOf(folder);
    const above: Promise<readonly (readonly ListNote[])[]> =
      source.loadFront !== undefined
        ? source.loadFront(folders).then((notes) => [notes])
        : Promise.all(folders.map((at) => source.load(at, false).then((each) => each?.notes ?? [])));
    const [result, aboveNotes] = await Promise.all([source.load(folder, true, PAGE_DEPTH), above]);
    if (result === null) return { notes: [], complete: false };
    // Only the front notes above matter, and a note is never listed twice.
    const byPath = new Map(result.notes.map((note) => [note.path, note]));
    for (const each of aboveNotes) for (const note of each) if (!byPath.has(note.path)) byPath.set(note.path, note);
    const read: FolderRead = {
      notes: [...byPath.values()],
      complete: result.complete,
      ...(result.missing === undefined ? {} : { missing: result.missing }),
    };
    // A saved page that held everything is replaced by the whole folder only, never by part of it or by "not yet".
    const kept = folderIsSaved(source, folder) ? cachedFolder(source, folder) : undefined;
    const lesser = kept !== undefined && holdsFolder(kept, folder) && !holdsFolder(read, folder);
    if (started === generation && !lesser) {
      rememberFolder(source, folder, read);
      if (result.sheets !== undefined) rememberLifecycles(source, folder, result.notes, result.sheets, result.complete);
      rememberAboutWords(source, result.notes);
      if (holdsFolder(read, folder)) dropUnansweredSheets(source, folder);
    }
    return read;
  }), fresh);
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
 * note's `<name>.lifecycle.csv`) not named is kept as missing. A sheet the gateway could not read is left to be read.
 */
function rememberLifecycles(
  source: FolderListSource,
  folder: string,
  notes: readonly ListNote[],
  sheets: NonNullable<ListSource["sheets"]>,
  complete: boolean,
): void {
  const named = new Set<string>();
  for (const sheet of sheets) {
    named.add(sheet.path);
    if (sheet.text === null) continue;
    rememberBody(source, sheet.path, isEncryptedNote(sheet.text) ? { kind: "locked" } : { kind: "text", text: sheet.text });
  }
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

/**
 * A complete read that did not carry a sheet a saved copy held (the control plane's answer carries none): the saved
 * sheet goes, so its row reads it by name, as it does on a page with no copy. An old sheet never passes as current.
 */
function dropUnansweredSheets(source: FolderListSource, folder: string): void {
  const cache = cacheOf(source);
  const prefix = folder === "" ? "" : `${folder}/`;
  let dropped = false;
  for (const path of [...cache.bodies.keys()]) {
    if (!path.startsWith(prefix) || !path.endsWith(LIFECYCLE_SHEET) || !cache.saved.delete(savedMark("body", path))) continue;
    cache.bodies.delete(path);
    cache.bodyAt.delete(path);
    dropped = true;
  }
  if (dropped) changed();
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
export function readFronts(source: FolderListSource, folders: readonly string[], fresh = false): Promise<void> {
  const loadFront = source.loadFront;
  const wanted = [...new Set(folders.filter((folder) => folder !== ""))];
  if (loadFront === undefined || wanted.length === 0) return Promise.resolve();
  return once(source, `front\u0000${wanted.join("\u0000")}`, () => orForget(source, async () => {
    const started = generation;
    const notes = await loadFront(wanted);
    if (started !== generation) return;
    const byFolder = new Map<string, ListNote[]>(wanted.map((folder) => [folder, []]));
    for (const note of notes) byFolder.get(parentOf(note.path))?.push(note);
    const cache = cacheOf(source);
    for (const [folder, front] of byFolder) {
      keep(cache.front, folder, front);
      cache.saved.delete(savedMark("front", folder));
    }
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
        return readAbout(source, about, fresh);
      }),
    );
  }), fresh);
}

/** The about note a page draws its words from (`aboutNoteName`), or null where the folder has none. */
export function aboutOf(folder: string, front: readonly ListNote[]): string | null {
  if (folder === "") return null;
  const path = `${folder}/${ABOUT_NOTE}`;
  return front.some((note) => note.path === path) ? path : null;
}

/** A front note's words, read once and kept; read again with `fresh`. */
export function readAbout(source: FolderListSource, path: string, fresh = false): Promise<PanelBody> {
  const readBody = source.readBody;
  if (readBody === undefined) return Promise.resolve({ kind: "none" });
  const kept = cachedBody(source, path);
  // Words from a saved copy are drawn while they are read again, never taken as the answer.
  if (kept !== undefined && !fresh && !bodyIsSaved(source, path)) return Promise.resolve(kept);
  return once(source, `body\u0000${path}`, async () => {
    const started = generation;
    // A read that could not finish answers nothing (`readBody` null): a saved copy's words stay, still marked saved.
    const unanswered = () => (started === generation && bodyIsSaved(source, path) ? cachedBody(source, path) : undefined);
    let stands: PanelBody | undefined;
    let unread = false;
    const body = await readBody(path)
      .then((found): PanelBody => {
        unread = found === null;
        if (found === null) return (stands = unanswered()) ?? { kind: "missing" };
        // Said by the source, or by the text itself: an envelope is never drawn as words.
        if (found.encrypted || isEncryptedNote(found.text)) return { kind: "locked" };
        return { kind: "text", text: found.text };
      })
      .catch((error: unknown): PanelBody => {
        unread = !isServerRefusal(error);
        // Words held until now and refused: a saved page holds them too. A note that was never there clears nothing.
        const held = cachedBody(source, path)?.kind;
        if (!unread && (held === "text" || held === "locked")) forgetCopiesOf(source);
        return (unread ? (stands = unanswered()) : undefined) ?? { kind: "missing" };
      });
    if (started === generation && stands === undefined) {
      rememberBody(source, path, body);
      if (unread) cacheOf(source).unread.add(path);
    }
    return body;
  }, fresh);
}

/** Read the front notes of folders a listing shows, so opening one draws its title and words at once. */
export function preloadFronts(source: FolderListSource | undefined, folders: readonly string[]): void {
  if (source === undefined) return;
  const unknown = folders.filter((folder) => folder !== "" && cachedFront(source, folder) === undefined);
  if (unknown.length === 0) return;
  void readFronts(source, unknown).catch(() => {});
}

/** Everything a folder's page is drawn from, read ahead of opening it (a press on its row). */
export function preloadFolderPage(source: FolderListSource | undefined, folder: string): void {
  if (source === undefined) return;
  if (cachedFront(source, folder) === undefined) void readFronts(source, [folder]).catch(() => {});
  if (cachedFolder(source, folder) === undefined) void readFolder(source, folder).catch(() => {});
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
