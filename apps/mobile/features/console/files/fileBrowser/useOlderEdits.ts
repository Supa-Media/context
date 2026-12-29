/** File waiting edits by account. */
import { useCallback, useEffect, useMemo, useRef } from "react";
import { openStore } from "../../../offline/store";
import { afterPushedPage } from "../../../design/components/PushedPage";
import { useFlag } from "../../../flags/useFlag";
import { raceTimeout } from "../../storage/timeout";
import { queuedOpSender, queuedWriteSender } from "../queuedWrite";
import { useOlderEditsState, type OlderEditsView } from "../olderEdits/useOlderEditsState";
import type { OlderEditsIO, OlderNoteRead } from "../olderEdits/actions";
import type { OpOutcome, WriteOutcome } from "../../../offline/sync";
import { requestSyncSheet } from "../syncSheetRequest";
import { foldersToRefresh } from "../tree";
import { OPERATION_TIMEOUT_MS } from "./timing";
import type { FileBrowserOptions } from "./types";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { ListingsValues } from "./useListings";
import type { OfflineQueueValues } from "./useOfflineQueue";
import type { OpenNoteValues } from "./useOpenNote";

/** `files.readNotes` takes at most this many paths. */
const READ_BATCH = 50;

type OlderEditsDeps =
  & { options: FileBrowserOptions }
  & Pick<FileActionsValues, "archiveEntry" | "createDirectory" | "listFiles" | "moveEntry" | "readNote" | "readNotesAction" | "trashEntry" | "workspaceId" | "writeNote">
  & Pick<BrowserStateValues, "selectedPath">
  & Pick<OfflineQueueValues, "listingsRef" | "offline">
  & Pick<ListingsValues, "refresh" | "reportRefreshFailure">
  & Pick<OpenNoteValues, "select">;

export function useOlderEdits(deps: OlderEditsDeps): { olderEdits: OlderEditsView | undefined } {
  const on = useFlag("offline.older-edits");
  const { offline, options, selectedPath, workspaceId } = deps;
  const latest = useRef(deps);
  latest.current = deps;

  const shown = on && workspaceId !== null && options.canEdit && offline.ready;
  const io = useMemo<OlderEditsIO | null>(() => {
    if (!shown || workspaceId === null) return null;
    const { archiveEntry, createDirectory, listFiles, moveEntry, readNote, readNotesAction, trashEntry, writeNote } = latest.current;
    const sendWrite = queuedWriteSender(writeNote);
    const sendOp = queuedOpSender({ moveEntry, archiveEntry, trashEntry, createDirectory });
    const timed = async <T,>(work: Promise<T>): Promise<T> => {
      const settled = await raceTimeout(work, {
        ms: OPERATION_TIMEOUT_MS,
        schedule: (fn, ms) => setTimeout(fn, ms),
        cancel: (handle) => clearTimeout(handle),
      });
      if (settled.kind === "value") return settled.value;
      if (settled.kind === "failed") throw settled.error;
      throw new Error("Timed out.");
    };
    const timedOutcome = async <T extends WriteOutcome | OpOutcome>(work: Promise<T>): Promise<T> => {
      const settled = await raceTimeout(work, {
        ms: OPERATION_TIMEOUT_MS,
        schedule: (fn, ms) => setTimeout(fn, ms),
        cancel: (handle) => clearTimeout(handle),
      });
      if (settled.kind === "value") return settled.value;
      return { kind: "failed", message: "" } as T;
    };
    return {
      store: openStore(),
      workspaceId,
      canEdit: () => latest.current.options.canEdit && latest.current.workspaceId === workspaceId,
      readNote: (path) => timed(readNote({ workspaceId, path })) as Promise<Awaited<ReturnType<OlderEditsIO["readNote"]>>>,
      readNotes: async (paths): Promise<readonly OlderNoteRead[]> => {
        const results: OlderNoteRead[] = [];
        for (let at = 0; at < paths.length; at += READ_BATCH) {
          const batch = [...paths.slice(at, at + READ_BATCH)];
          if (batch.length === 0) continue;
          const answer = await timed(readNotesAction({ workspaceId, paths: batch }));
          for (const result of answer.results as readonly OlderNoteRead[]) results.push(result);
        }
        return results;
      },
      listFolder: (path) => timed(listFiles({ workspaceId, path })) as Promise<Awaited<ReturnType<OlderEditsIO["listFolder"]>>>,
      sendWrite: (write) => timedOutcome(sendWrite(workspaceId, write)),
      sendOp: (op) => timedOutcome(sendOp(workspaceId, op)),
    };
  }, [shown, workspaceId]);

  const onSent = useCallback((path: string | null, touched: readonly string[]) => {
    const { listingsRef, refresh, reportRefreshFailure, select } = latest.current;
    void refresh(foldersToRefresh(touched, { loaded: Object.keys(listingsRef.current) })).catch(reportRefreshFailure);
    if (path !== null) afterPushedPage(() => select(path));
  }, []);
  const view = useOlderEditsState({ io, online: offline.reachability === "online", onSent, onLost: requestSyncSheet });

  const { close } = view;
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => closeRef.current(), [selectedPath]);

  return { olderEdits: on ? view : undefined };
}

export type OlderEditsValues = ReturnType<typeof useOlderEdits>;
