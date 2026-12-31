import { useCallback, useRef, type MutableRefObject } from "react";
import { opensAsDocument } from "../paths";
import {
  PREFETCH_SHOWN_FRESH_MS,
  PREFETCH_SHOWN_LIMIT,
  createNotePrefetch,
  splitBatch,
  type NotePrefetch,
} from "./notePrefetch";
import type { LedgerReads } from "./saveLedger";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { OfflineQueueValues } from "./useOfflineQueue";

/** What one `readNote` answers. */
export type NoteRead = Awaited<ReturnType<FileActionsValues["readNote"]>>;

type ReadAheadDeps =
  & Pick<FileActionsValues, "readNotesAction" | "workspaceId">
  & Pick<BrowserStateValues, "pendingMoveTo" | "pendingCreateTo" | "editorRef">
  & Pick<OfflineQueueValues, "offlineRef">
  & {
    ledgerReads: MutableRefObject<LedgerReads<NoteRead> | null>;
    /** One note's read, stamped on the save ledger. */
    timedRead: (path: string) => Promise<NoteRead>;
  };

/**
 * Reads asked for before the press (`notePrefetch.ts`), keyed by context and
 * the path the bucket knows the note by: `prefetch` for a pointer on a row,
 * `prefetchShown` for the notes a list shows. `useOpenNote` takes from
 * `readAhead` when the open lands.
 */
export function useReadAhead(deps: ReadAheadDeps) {
  const { workspaceId, readNotesAction, ledgerReads, timedRead, pendingMoveTo, pendingCreateTo, offlineRef, editorRef } = deps;
  const readAhead = useRef<NotePrefetch<NoteRead> | null>(null);
  if (readAhead.current === null) readAhead.current = createNotePrefetch<NoteRead>();
  const earlyKey = (path: string) => `${workspaceId ?? ""}\n${path}`;

  /**
   * The path the bucket knows `path` by, when reading it ahead is worth asking
   * for: only where `openNote` would ask the bucket anyway (online, a note that
   * exists there) and not the one the editor is holding. Otherwise `null`.
   */
  const readAheadSource = (path: string): string | null => {
    if (workspaceId === null || !opensAsDocument(path)) return null;
    if (pendingMoveTo(path) !== undefined || pendingCreateTo(path) !== undefined) return null;
    const offline = offlineRef.current;
    if (offline.reachability === "offline" || offline.pendingCreate(path) !== undefined) return null;
    if (editorRef.current.path === path) return null;
    return offline.serverPathOf(path);
  };

  /** Start reading a note somebody is about to open. */
  const prefetch = useCallback(
    (path: string): void => {
      const source = readAheadSource(path);
      if (source !== null) readAhead.current?.prefetch(earlyKey(source), () => timedRead(source));
    },
    [workspaceId],
  );

  /**
   * Read the first notes a list shows, in one batch: on a phone there is no
   * pointer to read ahead from, so a tap waited a whole read.
   */
  const prefetchShown = useCallback(
    (paths: readonly string[]): void => {
      if (workspaceId === null) return;
      const sources = [...new Set(paths.slice(0, PREFETCH_SHOWN_LIMIT).flatMap((path) => readAheadSource(path) ?? []))]
        .filter((source) => readAhead.current?.wants(earlyKey(source)) === true);
      if (sources.length === 0) return;
      const reads = splitBatch(sources, async (asked) => {
        const answer = await readNotesAction({ workspaceId, paths: [...asked] });
        const read = new Map<string, NoteRead>();
        for (const result of answer.results as readonly { path: string; outcome: string; note?: unknown; unbegun?: boolean }[]) {
          // On somebody's computer a list begins no shared document. Opened from this read, the note would be typed in
          // alone: no room, no cursors, and saves every couple of seconds. Only a read of its own begins one.
          if (result.unbegun === true) continue;
          if (result.outcome === "read" && result.note !== undefined) read.set(result.path, result.note as NoteRead);
        }
        return read;
      });
      for (const source of sources) {
        const read = () => ledgerReads.current!.read(() => reads.get(source)!);
        readAhead.current?.prefetch(earlyKey(source), read, PREFETCH_SHOWN_FRESH_MS);
      }
    },
    [readNotesAction, workspaceId],
  );

  return { readAhead, earlyKey, prefetch, prefetchShown };
}
