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

import { isServerRefusal } from "../browser/errors";
import { queryProjects } from "@context/projects/projectDirectory";
import { projectsFolderNow } from "../jobIcons/jobFoldersNow";
import { isEncryptedNote } from "../../encryption/envelope";
import { withoutTextExtension } from "@context/shared/src/fileKinds.cjs";
import type { FolderListSource, ListNote, ListSource } from "../listBlock/model";
import { ABOUT_NOTE } from "../paths";
import { FRONT_NOTES } from "../../../../../mcp/src/lists/grammar.js";
import type { FileEntry } from "../types";
import type { PanelBody } from "./panel/usePanelBody";
import { forgetCopiesOf, forgetEmptied, forgetSourcePages, orForget } from "./pageCacheForget";
import { ancestorsOf, cacheOf, changed, keep, keepForTab, pageCacheGeneration, peek, savedMark, sourceReadVersion, type FolderRead, type SourceCache } from "./pageCacheStore";
import { behindIndex, rememberNamed } from "./projects/indexedLifecycles";

export { forgetSourcePages } from "./pageCacheForget";
export { ancestorsOf, forgetPageCache, pageCacheGeneration, pageCacheVersion, subscribePageCache, tabKeyOfBody, withoutText, type FolderRead } from "./pageCacheStore";

/** Bumped by every body kept (`rememberBody`, `touchBody`). */
let bodyTick = 0;

/** Something a page draws from landed beside this cache (`projects/indexedLifecycles.ts`): its readers draw again. */
export const rememberedElsewhere = changed;

export function cachedFront(source: FolderListSource | undefined, folder: string): readonly ListNote[] | undefined {
  if (source === undefined) return undefined;
  const cache = peek(source);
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
  if (cache === undefined) return undefined;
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

/** Drop a kept body, without drawing anything new: whoever draws it has it from elsewhere now. */
function forgetBody(source: FolderListSource, path: string): void {
  const cache = cacheOf(source);
  cache.bodies.delete(path);
  cache.bodyAt.delete(path);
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

/**
 * Whether a folder page's own notes, or its description's words, are still drawn from this browser's saved copy
 * (`useFolderNotes`'s `saved`). The listing outside that page gates row writes on the same answer.
 */
export function pageNotesSaved(source: FolderListSource | undefined, folder: string, browserCopy: boolean): boolean {
  return browserCopy && (folderIsSaved(source, folder) || bodyIsSaved(source, `${folder}/${ABOUT_NOTE}`));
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

/**
 * How deep a folder page reads (Dev2, 2026-12-16: "loading a page shouldn't need to load any more data than is in that
 * folder"): its own notes, its subfolders' notes (a row's progress counts them), and their subfolders' front notes.
 * Never the subtree: on @supa the Projects page read every note in every project, a page at a time.
 */
export const PAGE_DEPTH = 2;
const directoryLoads = new WeakMap<FolderListSource, object>();

/**
 * The folder's notes two levels down (`PAGE_DEPTH`), and the front notes of every folder
 * above it, since a status list is inherited (`statuses.ts`). Where the source
 * reads front notes by name the folders above cost one call; elsewhere each is
 * loaded without its subfolders.
 */
export function readFolder(source: FolderListSource, folder: string, fresh = false): Promise<FolderRead> {
  return once(source, `folder\u0000${folder}`, () => orForget(source, async () => {
    const started = pageCacheGeneration();
    let startedVersion = sourceReadVersion(source);
    const marker = folder && folder === projectsFolderNow() && source.queryNotes ? {} : undefined;
    const current = () => started === pageCacheGeneration() && startedVersion === sourceReadVersion(source) && (!marker || directoryLoads.get(source) === marker);
    if (marker) {
      directoryLoads.set(source, marker);
      try {
        // The first Projects read can require a web chunk the device has never cached.
        if (source.isOffline?.()) throw new Error("offline");
        // Never publish individual pages or count a partial result. A directory
        // has one level only and cannot stand in for its children's listings.
        const [rows, fronts] = await Promise.all([
          queryProjects(input => source.queryNotes!(input), folder, "list"),
          source.loadFront?.([folder, ...ancestorsOf(folder)]) ?? [],
        ]);
        // A root README can occur in both results. Keep its full status
        // definitions and the identity returned by the directory query.
        const byPath = new Map<string, ListNote>(rows.map(row => [row.path, row]));
        for (const note of fronts) {
          const row = byPath.get(note.path);
          if (row && note.noteId && row.noteId !== note.noteId) throw new Error("retry_query");
          byPath.set(note.path, row ? { ...note, noteId: row.noteId } : note);
        }
        const read: FolderRead = { notes: [...byPath.values()], complete: true, directoryOnly: true };
        if (folder !== "" && !read.notes.some((note) => note.path.startsWith(`${folder}/`))) {
          const before = sourceReadVersion(source);
          forgetEmptied(source, folder);
          if (startedVersion === before) startedVersion = sourceReadVersion(source);
        }
        if (current()) rememberFolder(source, folder, read);
        return read;
      } catch (error) {
        // The device mirror is still the offline reader. No widening a
        // rejected or incomplete SDK query into an unfiltered folder read.
        // A refusal is cleared by `orForget` below, copies included.
        if (!(error instanceof Error && error.message === "offline")) throw error;
      }
    }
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
    if (folder !== "" && result.complete && !read.notes.some((note) => note.path.startsWith(`${folder}/`))) {
      const before = sourceReadVersion(source);
      forgetEmptied(source, folder);
      // This read is the one that reported the folder emptied: its own fresh empty answer may still be kept.
      if (startedVersion === before) startedVersion = sourceReadVersion(source);
    }
    // A saved page that held everything is replaced by the whole folder only, never by part of it or by "not yet".
    const kept = folderIsSaved(source, folder) ? cachedFolder(source, folder) : undefined;
    const lesser = kept !== undefined && holdsFolder(kept, folder) && !holdsFolder(read, folder);
    if (current() && !lesser) {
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
  if (etags.size > 0) {
    rememberNamed(source, etags);
    void readBehindIndex(source);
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

/**
 * Read by name each sheet the index's answer here tells at another save than the listing named (`behindIndex`): saved
 * between the two calls. What is read is what the page holds, so its row draws it. One at a time, as there is rarely one.
 */
export async function readBehindIndex(source: FolderListSource): Promise<void> {
  for (const path of behindIndex(source)) await readAbout(source, path, true).catch(() => undefined);
}

/** A project's lifecycle sheet's name (`projects/lifecycle.ts` `LIFECYCLE_FILE`). */
export const LIFECYCLE_SHEET = "lifecycle.csv";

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
    const started = pageCacheGeneration();
    const startedVersion = sourceReadVersion(source);
    const notes = await loadFront(wanted);
    if (started !== pageCacheGeneration() || startedVersion !== sourceReadVersion(source)) return;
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
    const started = pageCacheGeneration();
    const startedVersion = sourceReadVersion(source);
    const current = () => started === pageCacheGeneration() && startedVersion === sourceReadVersion(source);
    // A read that could not finish answers nothing (`readBody` null): a saved copy's words stay, still marked saved.
    const unanswered = () => (current() && bodyIsSaved(source, path) ? cachedBody(source, path) : undefined);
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
        if (!unread && (held === "text" || held === "locked")) {
          forgetSourcePages(source);
          forgetCopiesOf(source);
        }
        return (unread ? (stands = unanswered()) : undefined) ?? { kind: "missing" };
      });
    if (current() && stands === undefined) {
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
