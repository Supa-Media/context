/** File waiting edits by account. */
import { useCallback, useEffect, useMemo, useRef } from "react";
import { openStore } from "../../../offline/store";
import { afterPushedPage } from "../../../design/components/PushedPage";
import { useFlag } from "../../../flags/useFlag";
import { queuedOpSender, queuedWriteSender } from "../queuedWrite";
import { useOlderEditsState, type OlderEditsView } from "../olderEdits/useOlderEditsState";
import type { OlderEditsIO } from "../olderEdits/actions";
import { requestSyncSheet } from "../syncSheetRequest";
import { foldersToRefresh } from "../tree";
import type { FileBrowserOptions } from "./types";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { ListingsValues } from "./useListings";
import type { OfflineQueueValues } from "./useOfflineQueue";
import type { OpenNoteValues } from "./useOpenNote";

type OlderEditsDeps =
  & { options: FileBrowserOptions }
  & Pick<FileActionsValues, "archiveEntry" | "createDirectory" | "listFiles" | "moveEntry" | "readNote" | "trashEntry" | "workspaceId" | "writeNote">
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
    const { archiveEntry, createDirectory, listFiles, moveEntry, readNote, trashEntry, writeNote } = latest.current;
    const sendWrite = queuedWriteSender(writeNote);
    const sendOp = queuedOpSender({ moveEntry, archiveEntry, trashEntry, createDirectory });
    return {
      store: openStore(),
      workspaceId,
      canEdit: () => latest.current.options.canEdit && latest.current.workspaceId === workspaceId,
      readNote: (path) => readNote({ workspaceId, path }) as ReturnType<OlderEditsIO["readNote"]>,
      listFolder: (path) => listFiles({ workspaceId, path }) as ReturnType<OlderEditsIO["listFolder"]>,
      sendWrite: (write) => sendWrite(workspaceId, write),
      sendOp: (op) => sendOp(workspaceId, op),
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
