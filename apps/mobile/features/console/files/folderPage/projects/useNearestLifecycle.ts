/**
 * The lifecycle.csv a project's Status section is drawn from (SUPA-191 fix 2, 2026-12-09): the first of
 * `paths` (nearest first, `lifecycleCandidates`) that holds words, read through the page's own source as the
 * panel reads any note (`usePanelBody`, `pageCache.readAbout`). Its own copy when it has one, else the folder's
 * above it, which the panel shows as not started. Read again whenever the device's notes change. What the page's
 * level read already holds is used as it is (Dev2, 2026-12-16: one bulk read, not one per row).
 */

import { useEffect, useState } from "react";
import type { FolderListSource } from "../../listBlock/model";
import { cachedBody, readAbout } from "../pageCache";
import type { PanelBody } from "../panel/usePanelBody";

export interface NearestLifecycle {
  /** The file read: the nearest of the paths that holds words, else the first (the project's own). */
  readonly path: string;
  readonly body: PanelBody;
}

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

export function useNearestLifecycle(source: FolderListSource | undefined, paths: readonly string[] | null): NearestLifecycle | null {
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
    const known = changes === 0 ? kept(source, list) : null;
    if (known !== null) {
      setRead({ key, nearest: known });
      return;
    }
    let current = true;
    void (async () => {
      for (const path of list) {
        const fresh = changes > 0;
        const body = await readAbout(source, path, fresh);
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
  }, [key, source, changes]);

  if (key === null || paths === null || paths.length === 0 || source?.readBody === undefined) return null;
  if (read?.key === key) return read.nearest;
  return kept(source, paths) ?? { path: paths[0]!, body: { kind: "loading" } };
}
