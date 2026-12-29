/**
 * Where `pageCache.ts` keeps what folder pages are drawn from: one cache per source, its few pages kept for the tab,
 * and who hears of a change. Nothing here reads the server; `pageCacheForget.ts` is what takes things out again.
 */

import type { FolderListSource, ListNote } from "../listBlock/model";
import type { FileEntry } from "../types";
import type { PanelBody } from "./panel/usePanelBody";
import { forgetTabPages, keepSection, keptSection } from "./pageCacheTab";
import { baseOf } from "./sourceBase";

export interface FolderRead {
  readonly directoryOnly?: boolean;
  readonly notes: readonly ListNote[];
  readonly complete: boolean;
  readonly missing?: readonly string[];
}

export interface SourceCache {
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

export const savedMark = (kind: "front" | "folder" | "body", at: string) => `${kind}\u0000${at}`;

/** Folders and bodies kept per source, at most: a phone walks a few hundred folders at most in a session. */
const MAX_KEPT = 400;

let caches = new WeakMap<FolderListSource, SourceCache>();
/** Bumped by `forgetPageCache`: a read that started before it files nothing. */
let generation = 0;
/** Bumped per source by every refusal or emptied-folder clear: a read of that source already in flight files nothing. */
const sourceVersions = new WeakMap<object, number>();

export function sourceReadVersion(source: FolderListSource): number {
  return sourceVersions.get(baseOf(source)) ?? 0;
}

export function bumpSourceReadVersion(source: FolderListSource): number {
  const base = baseOf(source);
  const next = (sourceVersions.get(base) ?? 0) + 1;
  sourceVersions.set(base, next);
  return next;
}
const listeners = new Set<() => void>();
let version = 0;

/**
 * What later code keeps beside this cache (`projects/indexedLifecycles.ts`). It says so when it loads, rather than being
 * imported here, so a first load carries none of it. Before it loads it holds nothing to forget.
 */
export interface KeptBeside {
  readonly forgetAll: () => void;
  readonly forgetSource: (source: FolderListSource) => void;
}
const beside = new Set<KeptBeside>();

export function keepBeside(kept: KeptBeside): void {
  beside.add(kept);
}

/** The server refused this reader: what is kept beside the cache for `source` goes too. */
export function forgetBeside(source: FolderListSource): void {
  for (const kept of beside) kept.forgetSource(source);
}

/** Folders and front notes kept for the tab across a reload (`pageCacheTab.ts`): a few pages, not every one. */
const TAB_FOLDERS = 12;
const TAB_FRONTS = 200;

export function cacheOf(from: FolderListSource): SourceCache {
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
export function peek(source: FolderListSource): SourceCache | undefined {
  return caches.get(baseOf(source)) ?? (source.tabKey === undefined ? undefined : cacheOf(source));
}

/** A note's whole text is never kept for the tab: only what a page draws. */
export const withoutText = (notes: readonly ListNote[]): ListNote[] =>
  notes.map((note) => {
    if (note.text === undefined) return note;
    const { text: _text, ...rest } = note;
    return rest;
  });

export function keepForTab(source: FolderListSource, cache: SourceCache): void {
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

export function changed(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

export function keep<V>(map: Map<string, V>, key: string, value: V): void {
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
  for (const kept of beside) kept.forgetAll();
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
