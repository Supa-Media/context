/**
 * Derives each project's status from its own `lifecycle.csv` when present (Steve Jobs, t_iict, 2026-12-19; SUPA-260),
 * eliminating duplicated status state between `about.md` and `lifecycle.csv`.
 *
 * Reads synchronously from `pageCache` (populated by the folder's bulk read via `rememberLifecycles`) so there is no
 * flicker or per-row network waterfall, and falls back to `readAbout` only for items not yet in cache. Re-derives
 * whenever the source notifies of note changes.
 */

import { useEffect, useMemo, useState } from "react";
import type { FolderListSource } from "../../listBlock/model";
import type { FolderItem } from "../model";
import { cachedBody, readAbout } from "../pageCache";
import type { PanelBody } from "../panel/usePanelBody";
import { deriveProjectStatus, lifecyclePathOf, parseLifecycle, type LifecycleStep } from "./lifecycle";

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
  const [loaded, setLoaded] = useState<ReadonlyMap<string, PanelBody>>(() => new Map());
  const [changes, setChanges] = useState(0);
  const subscribe = source?.subscribe;

  useEffect(() => {
    if (subscribe === undefined) return;
    return subscribe(() => setChanges((count) => count + 1));
  }, [subscribe]);

  const ownPaths = useMemo(() => items.map((item) => lifecyclePathOf(item.path, item.kind)), [items]);
  const pathsKey = ownPaths.join("\n");

  useEffect(() => {
    if (source === undefined || source.readBody === undefined || pathsKey === "") return;
    const paths = pathsKey.split("\n");
    const fresh = changes > 0;
    const toRead = fresh
      ? paths
      : paths.filter((path) => {
          const body = cachedBody(source, path);
          return body === undefined || body.kind === "loading";
        });
    if (toRead.length === 0) return;
    let current = true;
    void Promise.all(toRead.map(async (path) => [path, await readAbout(source, path, fresh)] as const)).then((entries) => {
      if (!current) return;
      setLoaded((prev) => {
        const next = new Map(prev);
        for (const [path, body] of entries) next.set(path, body);
        return next;
      });
    });
    return () => {
      current = false;
    };
  }, [source, pathsKey, changes]);

  return useMemo(() => {
    if (source === undefined) return [...items];
    return items.map((item, at) => {
      const ownPath = ownPaths[at]!;
      const body = cachedBody(source, ownPath) ?? loaded.get(ownPath);
      if (body === undefined || body.kind !== "text") return item;
      return deriveItemStatus(item, parseLifecycle(body.text));
    });
  }, [items, ownPaths, source, loaded, changes]);
}
