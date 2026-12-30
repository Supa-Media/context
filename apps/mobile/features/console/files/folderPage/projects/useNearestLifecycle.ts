/**
 * The lifecycle.csv a project's Status section is drawn from (SUPA-191 fix 2, 2026-12-09): the first of
 * `paths` (nearest first, `lifecycleCandidates`) that holds words, read through the page's own source as the
 * panel reads any note (`usePanelBody`, `pageCache.readAbout`). Its own copy when it has one, else the folder's
 * above it, which the panel shows as not started. Read again whenever the device's notes change. What the page's
 * level read already holds is used as it is (Dev2, 2026-12-16: one bulk read, not one per row).
 *
 * A row or card (`fromIndex`) whose sheet the page does not hold draws from the project index's answer first
 * (`indexedLifecycles.ts`, SUPA-310), on opening and after a change alike, and reads by name only without one.
 *
 * On a change, the page re-reads its folder at once, and that one read brings every row's sheet back
 * (`pageCache.rememberLifecycles`). So a row waits for it and reads by name only a sheet it did not refresh, at most
 * `FRESH_READS` at a time across the page, one read per path however many rows ask (SUPA-203, 2026-12-23: every row
 * re-read its own sheet on every change, about 150 `/files/read` calls at once into the workspace object, which
 * overloaded it).
 */

import { useEffect, useState, useSyncExternalStore } from "react";
import type { FolderListSource } from "../../listBlock/model";
import { bodyClock, bodyKeptAt, cachedBody, folderReadsSettled, readAbout, subscribePageCache } from "../pageCache";
import { isReadCancelled } from "../../folderReadQueue";
import type { PanelBody } from "../panel/usePanelBody";
import { indexedAt, indexedSettled } from "./indexedLifecycles";

export interface NearestLifecycle {
  /** The file read: the nearest of the paths that holds words, else the first (the project's own). */
  readonly path: string;
  readonly body: PanelBody;
}

/** Sheets read by name at once after a change, across every row of every page. */
export const FRESH_READS = 6;

const found = (body: PanelBody | undefined) => body !== undefined && (body.kind === "text" || body.kind === "locked");

/** What is already kept for `paths`, nearest first, without a read: null while a nearer one is not known yet. */
function kept(source: FolderListSource, paths: readonly string[]): NearestLifecycle | null {
  for (const path of paths) {
    const body = cachedBody(source, path);
    if (body === undefined || body.kind === "loading") return null;
    if (found(body)) return { path, body };
  }
  return { path: paths[0]!, body: { kind: "missing" } };
}

let running = 0;
const queue: (() => void)[] = [];

/** `read`, once fewer than `FRESH_READS` others run. */
async function limited<T>(read: () => Promise<T>): Promise<T> {
  if (running >= FRESH_READS) await new Promise<void>((resolve) => queue.push(resolve));
  running += 1;
  try {
    return await read();
  } finally {
    running -= 1;
    queue.shift()?.();
  }
}

/**
 * Counts fresh reads as they start. Every row seeing one change runs its effect before any read for it starts, so they
 * all see the same count, and a read that started after it is one they may share.
 */
let started = 0;

interface FreshRead {
  /** `started` when the read began; null while it waits for a turn, so it will begin after any change seen now. */
  at: number | null;
  body: Promise<PanelBody>;
}

/** Fresh reads in flight per source and path. */
let freshReads = new WeakMap<FolderListSource, Map<string, FreshRead>>();

/** `path` read again for a change seen when `started` was `seen`: joins a read begun after that, else starts one. */
function readFresh(source: FolderListSource, path: string, seen: number): Promise<PanelBody> {
  const byPath = freshReads.get(source) ?? new Map<string, FreshRead>();
  freshReads.set(source, byPath);
  const going = byPath.get(path);
  if (going !== undefined && (going.at === null || going.at > seen)) return going.body;
  const entry: FreshRead = { at: null, body: Promise.resolve<PanelBody>({ kind: "missing" }) };
  entry.body = limited(() => {
    started += 1;
    entry.at = started;
    return readAbout(source, path, true);
  }).finally(() => {
    if (byPath.get(path) === entry) byPath.delete(path);
  });
  byPath.set(path, entry);
  return entry.body;
}

/** Forget the reads in flight and the queue (tests). */
export function forgetFreshLifecycleReads(): void {
  freshReads = new WeakMap();
  running = 0;
  queue.length = 0;
}

export function useNearestLifecycle(source: FolderListSource | undefined, paths: readonly string[] | null, fromIndex = false): NearestLifecycle | null {
  const key = paths === null ? null : paths.join("\n");
  const [read, setRead] = useState<{ key: string; nearest: NearestLifecycle } | null>(null);
  const [changes, setChanges] = useState(0);
  const subscribe = source?.subscribe;

  useEffect(() => {
    if (subscribe === undefined) return;
    return subscribe(() => setChanges((count) => count + 1));
  }, [subscribe]);

  useEffect(() => {
    if (key === null || source === undefined || source.readBody === undefined) return;
    const list = key.split("\n");
    // What the page's level read already kept (`pageCache.rememberLifecycles`) is the answer: no read per row. Only a
    // change to the device's notes reads again.
    const known = changes === 0 ? (kept(source, list) ?? (fromIndex ? (indexedAt(source, list[0]!) ?? null) : null)) : null;
    if (known !== null) {
      setRead({ key, nearest: known });
      return;
    }
    let current = true;
    // The change is seen now: a sheet kept after `since`, or a read begun after `seen`, answers it.
    const since = bodyClock();
    const seen = started;
    void (async () => {
      if (changes > 0) await folderReadsSettled(source);
      // A sheet the page holds is read again itself, so what it holds never stays behind the index.
      if (fromIndex && cachedBody(source, list[0]!) === undefined) {
        await indexedSettled(source);
        // Forgotten on every change, so an answer here was asked for after this one.
        const nearest = indexedAt(source, list[0]!);
        if (!current) return;
        if (nearest !== undefined) {
          setRead({ key, nearest });
          return;
        }
      }
      for (const path of list) {
        if (!current) return;
        const refreshed = changes > 0 && bodyKeptAt(source, path) > since ? cachedBody(source, path) : undefined;
        let body: PanelBody;
        try {
          body =
            refreshed !== undefined && refreshed.kind !== "loading"
              ? refreshed
              : changes > 0
                ? await readFresh(source, path, seen)
                : await readAbout(source, path, false);
        } catch (error) {
          if (isReadCancelled(error)) return;
          body = { kind: "missing" };
        }
        if (!current) return;
        if (found(body)) {
          setRead({ key, nearest: { path, body } });
          return;
        }
      }
      if (current) setRead({ key, nearest: { path: list[0]!, body: { kind: "missing" } } });
    })();
    return () => {
      current = false;
    };
  }, [key, source, changes, fromIndex]);

  // A sheet the index told an older save of is read by itself after the row drew it (`pageCache.readBehindIndex`).
  const drawn = fromIndex && read !== null && read.key === key ? read.nearest.path : null;
  const heldNow = () => (drawn === null || source === undefined ? undefined : cachedBody(source, drawn));
  const held = useSyncExternalStore(subscribePageCache, heldNow, heldNow);
  useEffect(() => {
    if (key !== null && drawn !== null && held !== undefined && found(held)) setRead({ key, nearest: { path: drawn, body: held } });
  }, [key, drawn, held]);

  if (key === null || paths === null || paths.length === 0 || source?.readBody === undefined) return null;
  if (read?.key === key) return read.nearest;
  return kept(source, paths) ?? (fromIndex && changes === 0 ? indexedAt(source, paths[0]!) : undefined) ?? { path: paths[0]!, body: { kind: "loading" } };
}
