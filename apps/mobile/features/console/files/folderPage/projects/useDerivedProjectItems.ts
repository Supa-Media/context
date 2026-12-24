/**
 * Derives each project's status from its own `lifecycle.csv` when present (Steve Jobs, t_iict, 2026-12-19; SUPA-260),
 * eliminating duplicated status state between `about.md` and `lifecycle.csv`.
 *
 * Reads synchronously from `pageCache` (populated by the folder's bulk read via `rememberLifecycles`) and subscribes
 * to `pageCache` updates so bulk sheet landings apply immediately with zero per-row network calls. Falls back to
 * the project index's answer the item carries (`FolderItem.lifecycle`, SUPA-310), then to bounded `readAbout` reads
 * only for items with neither, never re-fetching all rows on `source.subscribe`.
 */

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { FolderListSource } from "../../listBlock/model";
import type { FolderItem } from "../model";
import { cachedBody, pageCacheVersion, readAbout, subscribePageCache } from "../pageCache";
import type { PanelBody } from "../panel/usePanelBody";
import { nearestFromIndex } from "./useNearestLifecycle";
import { deriveProjectStatus, lifecyclePathOf, parseLifecycle, type LifecycleStep } from "./lifecycle";

/** Fallback per-row lifecycle reads in flight at once when a source did not deliver bulk sheets. */
const READ_CONCURRENCY = 6;

/** What the project index says of a project's own sheet: its words, or missing where a folder's above it governs. */
function indexedOwn(item: FolderItem, ownPath: string): PanelBody | undefined {
  if (item.lifecycle === undefined) return undefined;
  const nearest = nearestFromIndex(item.lifecycle);
  return nearest.path === ownPath ? nearest.body : { kind: "missing" };
}

/** Apply `deriveProjectStatus` to one `FolderItem`, keeping the same reference when status is unchanged. */
export function deriveItemStatus(item: FolderItem, steps: readonly LifecycleStep[] | null): FolderItem {
  const status = deriveProjectStatus(steps, item.status);
  return status === item.status ? item : { ...item, status };
}

/**
 * Return `items` with each project's `status` derived from its own `lifecycle.csv` (when `source` is provided
 * and the project has its own sheet). Projects without their own `lifecycle.csv` keep their `about.md` status.
 */
export function useDerivedProjectItems(items: readonly FolderItem[], source: FolderListSource | undefined): FolderItem[] {
  return useDerivedProjectItemsState(items, source).items;
}

/** Whether every one of `paths` has an answer (words, missing or locked), from the page cache or this hook's own reads. */
export function lifecyclesKnown(
  source: FolderListSource | undefined,
  paths: readonly string[],
  loaded: ReadonlyMap<string, PanelBody>,
): boolean {
  if (source === undefined || source.readBody === undefined) return true;
  return paths.every((path) => {
    const body = cachedBody(source, path) ?? loaded.get(path);
    return body !== undefined && body.kind !== "loading";
  });
}

/**
 * `useDerivedProjectItems`, and whether every project's own lifecycle.csv has answered yet (Instant pages A4,
 * SUPA-272). Until it has, a row's status is its about.md's and can still move the row to another group when the
 * sheet lands, which is the jump a page holds its place against.
 */
export function useDerivedProjectItemsState(
  items: readonly FolderItem[],
  source: FolderListSource | undefined,
): { readonly items: FolderItem[]; readonly known: boolean } {
  const [loaded, setLoaded] = useState<ReadonlyMap<string, PanelBody>>(() => new Map());
  const cacheVersion = useSyncExternalStore(subscribePageCache, pageCacheVersion, pageCacheVersion);

  const ownPaths = useMemo(() => items.map((item) => lifecyclePathOf(item.path, item.kind)), [items]);
  // A project the index answered needs no read of its own, and its answer is known.
  const askedPaths = useMemo(() => ownPaths.filter((_, at) => items[at]!.lifecycle === undefined), [items, ownPaths]);
  const pathsKey = askedPaths.join("\n");

  useEffect(() => {
    if (source === undefined || source.readBody === undefined || pathsKey === "") return;
    const paths = pathsKey.split("\n");
    const toRead = paths.filter((path) => {
      const body = cachedBody(source, path);
      return body === undefined || body.kind === "loading";
    });
    if (toRead.length === 0) return;
    let current = true;
    void (async () => {
      for (let at = 0; at < toRead.length && current; at += READ_CONCURRENCY) {
        const batch = toRead.slice(at, at + READ_CONCURRENCY).filter((path) => {
          // A bulk `readFolder` landing while earlier batches ran populates `pageCache` for every remaining row.
          const body = cachedBody(source, path);
          return body === undefined || body.kind === "loading";
        });
        if (batch.length === 0) continue;
        const entries = await Promise.all(batch.map(async (path) => [path, await readAbout(source, path, false)] as const));
        if (!current) return;
        setLoaded((prev) => {
          const next = new Map(prev);
          for (const [path, body] of entries) next.set(path, body);
          return next;
        });
      }
    })();
    return () => {
      current = false;
    };
  }, [source, pathsKey]);

  const derived = useMemo(() => {
    void cacheVersion;
    if (source === undefined) return [...items];
    return items.map((item, at) => {
      const ownPath = ownPaths[at]!;
      const body = cachedBody(source, ownPath) ?? indexedOwn(item, ownPath) ?? loaded.get(ownPath);
      if (body === undefined || body.kind !== "text") return item;
      return deriveItemStatus(item, parseLifecycle(body.text));
    });
  }, [items, ownPaths, source, loaded, cacheVersion]);
  const known = useMemo(() => {
    void cacheVersion;
    return lifecyclesKnown(source, askedPaths, loaded);
  }, [source, askedPaths, loaded, cacheVersion]);
  return { items: derived, known };
}
