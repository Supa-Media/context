/**
 * Derives each project's status from its own `lifecycle.csv` when present (Steve Jobs, t_iict, 2026-12-19; SUPA-260),
 * eliminating duplicated status state between `about.md` and `lifecycle.csv`.
 *
 * Reads synchronously from `pageCache` (populated by the folder's bulk read via `rememberLifecycles`) and subscribes
 * to `pageCache` updates so bulk sheet landings apply immediately with zero per-row network calls. Falls back to
 * the project index's answer (`indexedLifecycles.ts`, SUPA-310), then to bounded `readAbout` reads only for items with
 * neither, never re-fetching all rows on `source.subscribe`.
 */

import { diagnoseProject } from "@context/projects/diagnoseProject";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { FolderListSource } from "../../listBlock/model";
import type { FolderItem } from "../model";
import { cachedBody, pageCacheVersion, readAbout, subscribePageCache } from "../pageCache";
import type { PanelBody } from "../panel/usePanelBody";
import { indexedSettled, lastIndexedAt, savedIndexedAt, type IndexedNearest } from "./indexedLifecycles";
import { currentSteps, deriveProjectStatus, lifecyclePathOf, parseLifecycle, type LifecycleStep } from "./lifecycle";

const stages: Readonly<Record<string, string>> = {
  brief: "Brief", "plan-check": "Plan review", scope: "Scoping", fields: "Assignment", code: "Build",
  "code-check": "Code review", ux: "Design review", qa: "QA", live: "Live verification",
};

/** A step title often describes its future verdict ("Code approved"). */
function stageLabel(id: string, step: string, state: string) {
  const name = Object.hasOwn(stages, id) ? stages[id] : step;
  return name + (["failed", "blocked", "parked"].includes(state) ? " · " + state : "");
}

/** Fallback per-row lifecycle reads in flight at once when a source did not deliver bulk sheets. */
const READ_CONCURRENCY = 6;
const EMPTY_BODIES = new Map<string, PanelBody>();

/** A project's own sheet as the page holds it, else as the index tells it: missing where a folder's above it governs. */
function ownBody(source: FolderListSource, path: string): PanelBody | undefined {
  const kept = cachedBody(source, path);
  if (kept !== undefined && kept.kind !== "loading") return kept;
  return ownOf(lastIndexedAt(source, path), path) ?? kept;
}

function ownOf(indexed: IndexedNearest | undefined, path: string): PanelBody | undefined {
  return indexed === undefined ? undefined : indexed.path === path ? indexed.body : { kind: "missing" };
}

/** What a row draws: its answer, else what the page's saved copy held, which is still read again (`unread` below). */
function drawnBody(source: FolderListSource, path: string, loaded: ReadonlyMap<string, PanelBody>): PanelBody | undefined {
  const answered = ownBody(source, path) ?? loaded.get(path);
  return answered !== undefined && answered.kind !== "loading" ? answered : (ownOf(savedIndexedAt(source, path), path) ?? answered);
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
    const body = drawnBody(source, path, loaded);
    return body !== undefined && body.kind !== "loading";
  });
}

/**
 * `useDerivedProjectItems`, and whether every project's own lifecycle.csv has answered yet (Instant pages A4,
 * SUPA-272). Until it has, a row's status is its about.md's and can still move the row to another group when the
 * sheet lands, which is the jump a page holds its place against. `held` is the projects whose lifecycle is parked at
 * its open step: their status still says how far they got.
 */
export function useDerivedProjectItemsState(
  items: readonly FolderItem[],
  source: FolderListSource | undefined,
): { readonly items: FolderItem[]; readonly known: boolean; readonly held: ReadonlySet<string> } {
  const [fallback, setLoaded] = useState<{ source: FolderListSource; bodies: ReadonlyMap<string, PanelBody> }>();
  const loaded = fallback && fallback.source === source ? fallback.bodies : EMPTY_BODIES;
  const cacheVersion = useSyncExternalStore(subscribePageCache, pageCacheVersion, pageCacheVersion);

  const ownPaths = useMemo(() => items.map((item) => lifecyclePathOf(item.path, item.kind)), [items]);
  const pathsKey = ownPaths.join("\n");

  useEffect(() => {
    if (source === undefined || source.readBody === undefined || pathsKey === "") return;
    const paths = pathsKey.split("\n");
    const unread = (path: string) => {
      const body = ownBody(source, path);
      return body === undefined || body.kind === "loading";
    };
    const toRead = paths.filter(unread);
    if (toRead.length === 0) return;
    let current = true;
    void (async () => {
      await indexedSettled(source);
      for (let at = 0; at < toRead.length && current; at += READ_CONCURRENCY) {
        const batch = toRead.slice(at, at + READ_CONCURRENCY).filter(unread);
        // A bulk `readFolder` landing while earlier batches ran populates `pageCache` for every remaining row.
        if (batch.length === 0) continue;
        const entries = await Promise.all(batch.map(async (path) => [path, await readAbout(source, path, false)] as const));
        if (!current) return;
        setLoaded((prev) => {
          const next = new Map(prev?.source === source ? prev.bodies : EMPTY_BODIES);
          for (const [path, body] of entries) next.set(path, body);
          return { source, bodies: next };
        });
      }
    })();
    return () => {
      current = false;
    };
  }, [source, pathsKey]);

  const { derived, held } = useMemo(() => {
    void cacheVersion;
    const held = new Set<string>();
    if (source === undefined) return { derived: [...items], held };
    const derived = items.map((item, at) => {
      const ownPath = ownPaths[at]!;
      const body = drawnBody(source, ownPath, loaded);
      if (body === undefined || body.kind !== "text") return item;
      const steps = parseLifecycle(body.text);
      const derived = deriveItemStatus(item, steps);
      const inactive = derived.status === "finished" ? "Finished" : derived.status === "backlog" ? "Backlog" : null;
      const open = inactive ? [] : currentSteps(steps);
      if (open[0]?.state === "parked") held.add(item.path);
      if (!steps.length) return derived;
      const diagnosis = diagnoseProject(item.properties, body.text);
      const stage = inactive ?? (diagnosis.state === "unavailable" ? "Unavailable" :
        open.map(step => stageLabel(step.id, step.step, step.state)).join(" / ") || "Finished");
      const clocks = open.map(row => ({step: row.step, estimate: row.estimateMinutes ?? 0, at: row.at, active: row.state === "active"}));
      return { ...derived, projectWork: { stage, diagnosis, clocks } };
    });
    return { derived, held };
  }, [items, ownPaths, source, loaded, cacheVersion]);
  const known = useMemo(() => {
    void cacheVersion;
    return lifecyclesKnown(source, ownPaths, loaded);
  }, [source, ownPaths, loaded, cacheVersion]);
  return { items: derived, known, held };
}
