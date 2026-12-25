/**
 * What the Data page and the pages under it read: notes of a few folders, and
 * dataset sheets by path, each through the page's own source, so at the
 * reader's clearance like everything else on the page.
 *
 * Sheets are read by name through `readBody` (a folder's notes are Markdown
 * only, so a sheet is never among them), as the Areas page reads each area's
 * `metrics.csv` (`folderPage/areas/useReadings.ts`), and kept the same way:
 * per source in memory, forgotten with `pageCache`, one read at a time, read
 * again when the listing says the sheet changed or after a while. A sheet
 * that is not there, a read that fails and one that comes back encrypted are
 * all null: the engine reads that as "can't read", and a metric over it is
 * drawn Hidden.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseSheet } from "../../../../../mcp/src/sheets/csv.js";
import type { FolderListSource, ListNote } from "../listBlock/model";
import { cachedFolder, pageCacheGeneration, readFolder, type FolderRead } from "../folderPage/pageCache";
import type { Sheet } from "./workOut";

export type ReadBody = NonNullable<FolderListSource["readBody"]>;

/** How long a sheet read stands before a page opening asks again, as the Areas page's readings do. */
const READ_AGAIN_AFTER = 15_000;

interface Kept {
  readonly generation: number;
  readonly read: Map<string, { sheet: Sheet | null; at: number; stamp: number }>;
  readonly reading: Map<string, Promise<Sheet | null>>;
}

let kept = new WeakMap<ReadBody, Kept>();

function keptFor(readBody: ReadBody): Kept {
  const generation = pageCacheGeneration();
  let found = kept.get(readBody);
  if (found !== undefined && found.generation !== generation) {
    // Signed out or left the workspace since: nothing read then is drawn now.
    kept = new WeakMap();
    found = undefined;
  }
  if (found === undefined) {
    found = { generation, read: new Map(), reading: new Map() };
    kept.set(readBody, found);
  }
  return found;
}

export function sheetOfText(text: string): Sheet | null {
  const parsed = parseSheet(text) as unknown as Sheet & { tooLarge?: boolean };
  return parsed.tooLarge === true ? null : { columns: parsed.columns, rows: parsed.rows };
}

function readSheet(readBody: ReadBody, path: string, stamp: number): Promise<Sheet | null> {
  const cache = keptFor(readBody);
  const going = cache.reading.get(path);
  if (going !== undefined) return going;
  const started = readBody(path)
    .catch(() => null)
    .then((body) => (body === null || body.encrypted ? null : sheetOfText(body.text)))
    .then((sheet) => {
      if (keptFor(readBody) === cache) cache.read.set(path, { sheet, at: Date.now(), stamp });
      return sheet;
    })
    .finally(() => {
      if (cache.reading.get(path) === started) cache.reading.delete(path);
    });
  cache.reading.set(path, started);
  return started;
}

/**
 * Sheets by path, each with the time its listing says it last changed (0 when
 * unknown). Null for a sheet not (yet) read, or one that cannot be read.
 */
export function useSheets(readBody: ReadBody | undefined, wanted: ReadonlyMap<string, number>): ReadonlyMap<string, Sheet | null> {
  const key = [...wanted].map(([path, stamp]) => `${path}@${stamp}`).join("\n");
  const [landed, setLanded] = useState(0);
  useEffect(() => {
    if (readBody === undefined || wanted.size === 0) return;
    const cache = keptFor(readBody);
    const now = Date.now();
    const stale = [...wanted].filter(([path, stamp]) => {
      const each = cache.read.get(path);
      return each === undefined || each.stamp !== stamp || (stamp === 0 && now - each.at > READ_AGAIN_AFTER);
    });
    if (stale.length === 0) return;
    let current = true;
    void Promise.all(stale.map(([path, stamp]) => readSheet(readBody, path, stamp))).then(() => {
      if (current) setLanded((count) => count + 1);
    });
    return () => {
      current = false;
    };
    // `key` names exactly the paths and how fresh each is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, readBody]);
  return useMemo(() => {
    const out = new Map<string, Sheet | null>();
    if (readBody === undefined) return out;
    const cache = keptFor(readBody);
    for (const path of wanted.keys()) out.set(path, cache.read.get(path)?.sheet ?? null);
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, readBody, landed]);
}

/** Whether every one of `paths` has been read at least once (so a missing value is missing, not loading). */
export function sheetsSettled(readBody: ReadBody | undefined, paths: Iterable<string>): boolean {
  if (readBody === undefined) return true;
  const cache = keptFor(readBody);
  for (const path of paths) if (!cache.read.has(path)) return false;
  return true;
}

/**
 * The notes of each of `folders`, subfolders included, as `pageCache` reads
 * and keeps them for folder pages; null for a folder not read yet. Read again
 * when the source says something changed.
 */
export function useFolderReads(source: FolderListSource | undefined, folders: readonly string[]): ReadonlyMap<string, readonly ListNote[] | null> {
  const { reads } = useFolderReadStates(source, folders);
  return useMemo(() => new Map([...reads].map(([folder, read]) => [folder, read?.notes ?? null])), [reads]);
}

export interface FolderReadStates {
  /** Each folder's read as `pageCache` keeps it; undefined for one with none. */
  readonly reads: ReadonlyMap<string, FolderRead | undefined>;
  /** How the latest try at each folder went, "failed" for one that got no answer; empty until the first try ends. */
  readonly tried: ReadonlyMap<string, "answered" | "failed">;
  /** Read every folder again now; resolves once that try has ended. */
  readonly again: () => Promise<void>;
}

const NOT_TRIED: ReadonlyMap<string, "answered" | "failed"> = new Map();

/** `useFolderReads`, saying also whether a folder with nothing to draw is still being read or could not be. */
export function useFolderReadStates(source: FolderListSource | undefined, folders: readonly string[]): FolderReadStates {
  const key = folders.join("\n");
  // The latest try to end, for the folders and source it was made for: another folder's says nothing of this one.
  const [ended, setEnded] = useState<{ key: string; source: FolderListSource; turn: number; tried: ReadonlyMap<string, "answered" | "failed"> } | null>(null);
  const turns = useRef(0);
  const read = useCallback(
    async (fresh: boolean, current: () => boolean): Promise<void> => {
      if (source === undefined || folders.length === 0) return;
      const turn = (turns.current += 1);
      const how = await Promise.all(
        folders.map(async (folder) => {
          try {
            await readFolder(source, folder, fresh);
            return [folder, "answered"] as const;
          } catch {
            return [folder, "failed"] as const;
          }
        }),
      );
      if (!current()) return;
      // An older try that ends late brings its notes (the cache holds them), but not its outcome.
      setEnded((held) => {
        const newer = held !== null && held.key === key && held.source === source && held.turn > turn;
        return { key, source, turn: newer ? held.turn : turn, tried: newer ? held.tried : new Map(how) };
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, source],
  );
  const live = useRef<typeof read | null>(null);
  useEffect(() => {
    if (source === undefined || folders.length === 0) return;
    live.current = read;
    const current = () => live.current === read;
    void read(false, current);
    const stop = source.subscribe?.(() => void read(true, current));
    return () => {
      live.current = null;
      stop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [read]);
  const again = useCallback(() => read(true, () => live.current === read), [read]);
  const reads = useMemo(
    () => new Map(folders.map((folder) => [folder, cachedFolder(source, folder)])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, source, ended],
  );
  const tried = ended !== null && ended.key === key && ended.source === source ? ended.tried : NOT_TRIED;
  return { reads, tried, again };
}
