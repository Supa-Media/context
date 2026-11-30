/**
 * Everything the Data page and the folder pages under it draw, in one place:
 * the sources and their datasets from the file browser's listings, the metric
 * notes and the areas that use them from the reader's notes, every dataset
 * sheet read by path, the Context source's two datasets counted from notes,
 * and each metric worked out over them. All of it at the reader's clearance
 * and nothing of it written (`docs/decisions/data-and-metrics.md`).
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import type { FolderListSource, ListNote } from "../listBlock/model";
import type { FolderListing } from "../types";
import { areasFolderNow } from "../jobIcons/jobFoldersNow";
import { contextSheets, countedFolders, foldersToRead } from "./contextSource";
import { metricsIn, usesByMetric, type MetricNote, type Use } from "./metrics";
import { metricsFolderOf, sourceBySlug, sourcesIn, type DataSource } from "./sources";
import { sheetsSettled, useFolderReads, useSheets } from "./useData";
import { workOut, type RowsOf, type Sheet, type Worked } from "./workOut";

export interface Listings {
  listingOf: (path: string) => FolderListing | undefined;
  loadListing: (path: string) => void;
}

export interface DataWorkspace {
  readonly sources: readonly DataSource[];
  readonly metrics: readonly MetricNote[];
  /** Areas that use each metric, by its name lower-cased. */
  readonly uses: ReadonlyMap<string, readonly Use[]>;
  /** Every dataset by path, the Context source's counted ones included; null for one not read or not readable. */
  readonly sheets: ReadonlyMap<string, Sheet | null>;
  readonly worked: ReadonlyMap<string, Worked>;
  /** False until the listings, notes and sheets have all come once: a value drawn before that would flicker. */
  readonly settled: boolean;
  readonly rowsOf: RowsOf;
  /** The data folder's notes: about.md lines and metric notes. */
  readonly notes: readonly ListNote[] | null;
}

const NO_NOTES: readonly ListNote[] = [];

const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** The folders outside the sources' own that their about notes' `sheets:` links point into, once each. */
export function foldersOfLinkedSheets(sources: readonly DataSource[]): string[] {
  const out = new Set<string>();
  for (const source of sources) {
    for (const dataset of source.datasets) {
      const folder = folderOf(dataset.path);
      if (!dataset.computed && folder !== source.folder) out.add(folder);
    }
  }
  return [...out];
}

/** Sheets and computed datasets, by `source/dataset`: what a formula reads. */
export function rowsReader(sources: readonly DataSource[], sheets: ReadonlyMap<string, Sheet | null>): RowsOf {
  const bySlug = sourceBySlug(sources);
  return (slug, name) => {
    const source = bySlug(slug);
    const dataset = source?.datasets.find((each) => each.name.toLowerCase() === name.toLowerCase());
    return dataset === undefined ? null : (sheets.get(dataset.path) ?? null);
  };
}

export function useDataWorkspace(dataFolder: string, source: FolderListSource | undefined, listings: Listings, now: number): DataWorkspace {
  const { listingOf, loadListing } = listings;
  /*
    Each listing is asked for once. `loadListing` is new whenever any listing
    lands, and a folder that is not there (the data folder before its first
    source) stays unlisted, so asking on every change asked forever: each
    not-found answer redrew the page and asked again.
  */
  const asked = useRef<{ source: FolderListSource | undefined; paths: Set<string> }>({ source, paths: new Set() });
  const askOnce = useCallback(
    (paths: readonly string[]) => {
      if (asked.current.source !== source) asked.current = { source, paths: new Set() };
      for (const path of paths) {
        if (asked.current.paths.has(path)) continue;
        asked.current.paths.add(path);
        loadListing(path);
      }
    },
    [source, loadListing],
  );
  const metricsFolder = metricsFolderOf(dataFolder);
  const top = listingOf(dataFolder);
  const children = useMemo(() => (top?.entries ?? []).filter((e) => e.kind === "folder").map((e) => e.path), [top]);
  // Each source folder's listing names its sheets; the data folder's names the sources.
  useEffect(() => {
    askOnce([dataFolder, ...children]);
  }, [dataFolder, children, askOnce]);

  const areas = areasFolderNow();
  const dataRead = useFolderReads(source, useMemo(() => [dataFolder, areas], [dataFolder, areas]));
  const dataNotes = dataRead.get(dataFolder) ?? null;
  const areaNotes = dataRead.get(areas) ?? null;
  const notes = dataNotes ?? NO_NOTES;
  // The listings change identity as they load; what is drawn follows their entries, and a sheet is read again when its listing says it changed.
  const listingKey = [dataFolder, ...children]
    .map((path) => {
      const entries = listingOf(path)?.entries;
      return `${path}:${entries?.length ?? -1}:${entries?.reduce((latest, entry) => Math.max(latest, entry.updatedAt ?? 0), 0) ?? 0}`;
    })
    .join("|");
  const sources = useMemo(
    () => sourcesIn(dataFolder, listingOf, notes),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dataFolder, notes, listingKey],
  );
  // A sheet a source's about.md links from elsewhere (an area's folder) is read by its own folder's listing, which
  // says when it changed: only the folders those links name are listed, nothing is searched.
  const linkedFolders = useMemo(() => foldersOfLinkedSheets(sources), [sources]);
  useEffect(() => {
    askOnce(linkedFolders);
  }, [linkedFolders, askOnce]);
  const linkedKey = linkedFolders
    .map((path) => {
      const entries = listingOf(path)?.entries;
      return `${path}:${entries?.length ?? -1}:${entries?.reduce((latest, entry) => Math.max(latest, entry.updatedAt ?? 0), 0) ?? 0}`;
    })
    .join("|");
  const order = useMemo(() => (listingOf(metricsFolder)?.entries ?? []).map((e) => e.path), [listingOf, metricsFolder]);
  const metrics = useMemo(() => metricsIn(metricsFolder, notes, order), [metricsFolder, notes, order]);
  const uses = useMemo(() => usesByMetric(areas, areaNotes ?? NO_NOTES), [areas, areaNotes]);

  // The Context source counts the folders its about.md names, from the reader's own notes of them.
  const context = sources.find((each) => each.kind === "context") ?? null;
  const counted = useMemo(() => countedFolders(context), [context]);
  const countRead = useFolderReads(source, useMemo(() => foldersToRead(counted), [counted]));

  const wanted = useMemo(() => {
    const out = new Map<string, number>();
    for (const each of sources) {
      for (const dataset of each.datasets) {
        if (dataset.computed) continue;
        const entries = listingOf(folderOf(dataset.path))?.entries ?? [];
        out.set(dataset.path, entries.find((entry) => entry.path === dataset.path)?.updatedAt ?? 0);
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, listingKey, linkedKey]);
  const read = useSheets(source?.readBody, wanted);
  const minute = Math.floor(now / 60_000);
  const sheets = useMemo(() => {
    const out = new Map(read);
    if (context !== null) {
      const counting = [...countRead.values()].flatMap((list) => list ?? []);
      const computed = contextSheets(counted, counting, minute * 60_000);
      for (const dataset of context.datasets) if (dataset.computed) out.set(dataset.path, computed.get(dataset.name) ?? null);
    }
    return out;
  }, [read, context, countRead, counted, minute]);
  const rowsOf = useMemo(() => rowsReader(sources, sheets), [sources, sheets]);
  const worked = useMemo(() => {
    const out = new Map<string, Worked>();
    for (const metric of metrics) out.set(metric.path, workOut(metric, rowsOf, minute * 60_000));
    return out;
  }, [metrics, rowsOf, minute]);

  const settled =
    dataNotes !== null &&
    top !== undefined &&
    children.every((child) => listingOf(child) !== undefined) &&
    linkedFolders.every((folder) => listingOf(folder) !== undefined) &&
    sheetsSettled(source?.readBody, wanted.keys()) &&
    [...countRead.values()].every((list) => list !== null);
  return { sources, metrics, uses, sheets, worked, settled, rowsOf, notes: dataNotes };
}
