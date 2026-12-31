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
import { pageCacheGeneration, type FolderRead } from "../folderPage/pageCache";
import { areasFolderNow } from "../jobIcons/jobFoldersNow";
import { contextSheets, countedFolders, foldersToRead } from "./contextSource";
import { metricsIn, usesByMetric, type MetricNote, type Use } from "./metrics";
import { metricsFolderOf, sourceBySlug, sourcesIn, type DataSource } from "./sources";
import { holdNotes, type NotesRead } from "./sourceNotes";
import { sheetsSettled, useFolderReads, useFolderReadStates, useSheets } from "./useData";
import { inputsOf, workOut, type RowsOf, type Sheet, type Worked } from "./workOut";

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
  /** How the read of those notes stands: what a source with no about.md here may say of itself (`sourceNotes.ts`). */
  readonly notesRead: NotesRead;
  /** The metrics named that are worked out elsewhere (the gateway, `elsewhere`), which this reads no sheet for. */
  readonly elsewhere: readonly MetricNote[];
}

const NO_NOTES: readonly ListNote[] = [];
const NO_METRICS: readonly MetricNote[] = [];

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

/**
 * The metrics `only` names (by `metricKey`), or every metric when `only` is null: a page that draws a few readings
 * works out only those.
 */
export function chosenMetrics(metrics: readonly MetricNote[], only: ReadonlySet<string> | null, keyOf: (name: string) => string): readonly MetricNote[] {
  return only === null ? metrics : metrics.filter((metric) => only.has(keyOf(metric.name)));
}

/** The dataset paths `metrics` read, the Context source's counted ones aside, and whether any reads one of those. */
export function sheetsRead(metrics: readonly MetricNote[], sources: readonly DataSource[]): { paths: Set<string>; counted: boolean } {
  const bySlug = sourceBySlug(sources);
  const paths = new Set<string>();
  let counted = false;
  for (const metric of metrics) {
    if (!metric.parsed.ok) continue;
    for (const input of inputsOf(metric.parsed.ast)) {
      const dataset = bySlug(input.source)?.datasets.find((each) => each.name.toLowerCase() === input.dataset.toLowerCase());
      if (dataset === undefined) continue;
      if (dataset.computed) counted = true;
      else paths.add(dataset.path);
    }
  }
  return { paths, counted };
}

/**
 * `metrics` split into those worked out here (`chosen`: one that counts notes, or whose formula cannot be read) and
 * those the gateway works out (`elsewhere`: one that reads only sheets), so the page reads no sheet for the second.
 */
export function splitElsewhere(metrics: readonly MetricNote[], sources: readonly DataSource[]): { chosen: readonly MetricNote[]; elsewhere: readonly MetricNote[] } {
  const chosen: MetricNote[] = [];
  const elsewhere: MetricNote[] = [];
  for (const metric of metrics) (!metric.parsed.ok || sheetsRead([metric], sources).counted ? chosen : elsewhere).push(metric);
  return { chosen, elsewhere };
}

/**
 * `only`: the metrics the page draws, by `metricKey`, or null (the default) for every one. The Areas and Bots pages
 * name only the metrics their areas track, so they read only the sheets those formulas name: every sheet in the data
 * folder was read for them before, about 7 MB in Supa's workspace on 2026-12-01 (the GitHub workflow-runs sheet alone
 * 2.3 MB), on every reload (Dev, 2026-12-01: "some pages load super slow, like the mail page, the area page, and the
 * bots page").
 */
export function useDataWorkspace(
  dataFolder: string,
  source: FolderListSource | undefined,
  listings: Listings,
  now: number,
  only: { names: ReadonlySet<string>; keyOf: (name: string) => string; elsewhere?: boolean } | null = null,
): DataWorkspace {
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
  const { reads: folderReads, tried, again } = useFolderReadStates(source, useMemo(() => [dataFolder, areas], [dataFolder, areas]));
  // What is on the page stays through a refresh that comes back with no answer; never past a sign-out (`generation`).
  const held = useRef<{ source: FolderListSource | undefined; folder: string; generation: number; read: FolderRead | undefined } | null>(null);
  const dataRead = useMemo(() => {
    const generation = pageCacheGeneration();
    const before = held.current;
    const same = before !== null && before.source === source && before.folder === dataFolder && before.generation === generation;
    const read = holdNotes(same ? before.read : undefined, folderReads.get(dataFolder));
    held.current = { source, folder: dataFolder, generation, read };
    return read;
  }, [source, dataFolder, folderReads]);
  const dataTried = tried.get(dataFolder);
  const notesRead = useMemo<NotesRead>(() => ({ read: dataRead, tried: dataTried, again }), [dataRead, dataTried, again]);
  const dataNotes = dataRead?.notes ?? null;
  const areaNotes = folderReads.get(areas)?.notes ?? null;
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
  const onlyNames = only?.names ?? null;
  const onlyKey = only?.keyOf;
  const onlyWords = onlyNames === null ? null : [...onlyNames].sort().join("\n");
  // The metrics worked out here, and the sheets they read: every one, unless the page named a few.
  const named = useMemo(
    () => (onlyNames === null || onlyKey === undefined ? metrics : chosenMetrics(metrics, onlyNames, onlyKey)),
    // `onlyWords` stands for `onlyNames`, which may be a new set with the same names on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [metrics, onlyWords, onlyKey],
  );
  // With `elsewhere`, a metric that reads only sheets is worked out by the gateway (`live/metricsRoute.js`), and only
  // one that counts notes, or whose formula cannot be read, is worked out here.
  const elsewhereOn = only?.elsewhere === true;
  const { chosen, elsewhere } = useMemo(() => (elsewhereOn ? splitElsewhere(named, sources) : { chosen: named, elsewhere: NO_METRICS }), [elsewhereOn, named, sources]);
  const reads = useMemo(() => (onlyWords === null ? null : sheetsRead(chosen, sources)), [onlyWords, chosen, sources]);

  // The Context source counts the folders its about.md names, from the reader's own notes of them.
  const context = sources.find((each) => each.kind === "context") ?? null;
  const counted = useMemo(() => countedFolders(context), [context]);
  const countsWanted = reads === null || reads.counted;
  const countRead = useFolderReads(source, useMemo(() => (countsWanted ? foldersToRead(counted) : []), [counted, countsWanted]));

  const wanted = useMemo(() => {
    const out = new Map<string, number>();
    for (const each of sources) {
      for (const dataset of each.datasets) {
        if (dataset.computed) continue;
        if (reads !== null && !reads.paths.has(dataset.path)) continue;
        const entries = listingOf(folderOf(dataset.path))?.entries ?? [];
        out.set(dataset.path, entries.find((entry) => entry.path === dataset.path)?.updatedAt ?? 0);
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sources, listingKey, linkedKey, reads]);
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
    for (const metric of chosen) out.set(metric.path, workOut(metric, rowsOf, minute * 60_000));
    return out;
  }, [chosen, rowsOf, minute]);

  const settled =
    dataNotes !== null &&
    top !== undefined &&
    children.every((child) => listingOf(child) !== undefined) &&
    linkedFolders.every((folder) => listingOf(folder) !== undefined) &&
    sheetsSettled(source?.readBody, wanted.keys()) &&
    [...countRead.values()].every((list) => list !== null);
  return { sources, metrics, uses, sheets, worked, settled, rowsOf, notes: dataNotes, notesRead, elsewhere };
}
