/**
 * The `FileBrowser` the hook hands back, memoised on everything in it.
 *
 * Part of `useFileBrowser`, moved out of that file verbatim. The facade calls
 * each part in the order the code used to run, so every hook is still called
 * in the same order with the same dependency lists; what a part reads from an
 * earlier one arrives in `deps`, and is the same value the code closed over
 * before.
 */
import { useMacAsleep, useMacReach } from "../device/useLocalNotes";
import type { FileBrowser } from "../browser";
import { useMemo } from "react";
import type { ToastSpec } from "../../../design/components/Toast";
import { put } from "../clipboard";
import { opensAsDocument } from "../paths";
import { noticeLine } from "../quietLines";
import { opsOf } from "../../../offline/outbox";
import { canSetVisibility } from "../../capabilities";
import type { useMacSharing } from "./useMacSharing";
import { describeOp } from "../pendingMarks";
import type { FileBrowserOptions } from "./types";
import type { FolderIconsValues } from "./useFolderIcons";
import type { FolderJobsValues } from "./useFolderJobs";
import type { BuiltInFoldersValues } from "./useBuiltInFolders";
import type { BatchValues } from "./useBatch";
import type { BrowserStateValues } from "./useBrowserState";
import type { ConflictsAndDraftsValues } from "./useConflictsAndDrafts";
import type { ContextMovesValues } from "./useContextMoves";
import type { CreateAndMoveValues } from "./useCreateAndMove";
import type { NoteCreateValues } from "./useNoteCreate";
import type { LinkedTitleValues } from "./useLinkedTitle";
import type { ListingsValues } from "./useListings";
import type { NoteReadsValues } from "./useNoteReads";
import type { OfflineQueueValues } from "./useOfflineQueue";
import type { OlderEditsValues } from "./useOlderEdits";
import type { OpenNoteValues } from "./useOpenNote";
import type { BesideNoteValues } from "./useBesideNote";
import type { PendingOpsValues } from "./usePendingOps";
import type { RowCommandsValues } from "./useRowCommands";
import type { LeavingValues } from "./useLeaving";
import type { OpeningNoticeValues } from "./useOpeningNotice";
import type { TrashedNoteValues } from "./useTrashedNote";
import type { StayingLineValues } from "./useStayingLine";
import type { SavingValues } from "./useSaving";
import type { ShareScopeValues } from "./useShareScope";
import type { SharesValues } from "./useShares";
import type { VisibilityValues } from "./useVisibility";
import type { WritesAndImagesValues } from "./useWritesAndImages";

type FileBrowserValueDeps =
  & { options: FileBrowserOptions; loadNoteIcon: FileBrowser["loadNoteIcon"] }
  & Pick<
    BrowserStateValues,
    | "busy"
    | "clipboard"
    | "dismissToast"
    | "editor"
    | "expanded"
    | "loading"
    | "navigations"
    | "renamed"
    | "notice"
    | "unreadable"
    | "didntOpen"
    | "notFound"
    | "opening"
    | "say"
    | "selectedPath"
    | "setClipboard"
    | "said"
    | "toasts"
  >
  & Pick<WritesAndImagesValues, "loadImage" | "storeImage" | "submitForm">
  & Pick<
    OfflineQueueValues,
    | "deviceNames"
    | "listings"
    | "mirrorStatus"
    | "offline"
    | "onExternalWrite"
    | "onSaved"
  >
  & Pick<
    NoteReadsValues,
    | "conflict"
    | "probeNotePath"
    | "readFormResponses"
    | "readRaw"
    | "retractFormResponse"
    | "updateFormResponse"
    | "voteForm"
  >
  & Pick<ListingsValues, "collapseAll" | "contextId" | "ensureListing" | "openSearchResult" | "readNotePaths" | "search" | "toggleFolder">
  & Pick<BesideNoteValues, "beside" | "closeBeside" | "deselect" | "openBeside" | "select">
  & Pick<LinkedTitleValues, "focusTitle" | "setTitleCaret" | "titleEdit" | "titleFocus">
  & Pick<SavingValues, "flushAutosave" | "save">
  & Pick<
    ConflictsAndDraftsValues,
    | "applyPluginNoteWrite"
    | "discard"
    | "discardLocalCopies"
    | "encryptedElsewhere"
    | "keepMine"
    | "resolveWith"
    | "setCollaborationDraft"
    | "setCollaborationOwned"
    | "setCollaborationState"
    | "setDraft"
    | "useTheirs"
  >
  & Pick<CreateAndMoveValues, "createFolder" | "move">
  & Pick<NoteCreateValues, "createDrawing" | "createLinkedNote" | "createNote" | "createUntitled">
  & Pick<
    ContextMovesValues,
    | "contextMoves"
    | "destinationFolders"
    | "moveDestinations"
    | "moveToContext"
    | "resumeContextMove"
  >
  & Pick<
    RowCommandsValues,
    | "archive"
    | "copyTo"
    | "destroy"
    | "download"
    | "workspaceExport"
    | "imageExport"
    | "duplicate"
    | "paste"
    | "rename"
  >
  & Pick<BatchValues, "archiveMany" | "copyManyTo" | "destroyMany" | "moveMany" | "restoreMany">
  & Pick<VisibilityValues, "setVisibility" | "updateStorageLayout">
  & ReturnType<typeof useMacSharing>
  & Pick<
    SharesValues,
    | "copyShareLink"
    | "linkPaths"
    | "notePathsIndexed"
    | "mayShare"
    | "openLinkPaths"
    | "revokeShare"
    | "setShareCollecting"
    | "setShareSlug"
    | "share"
    | "shares"
  >
  & Pick<ShareScopeValues, "setScope" | "setSharePreviewTitle">
  & Pick<PendingOpsValues, "answerOp" | "pending">
  & Pick<OlderEditsValues, "olderEdits">
  & Pick<FolderIconsValues, "iconOf" | "setIcon" | "suggestIcon">
  & Pick<FolderJobsValues, "moveFolder" | "placeFolder" | "setFolderSort">
  & Pick<BuiltInFoldersValues, "addBuiltInFolder" | "folderJobs" | "setFolderJob">
  & Pick<OpenNoteValues, "prefetch" | "prefetchShown">
  & Pick<OpeningNoticeValues, "archiveOpens" | "checkingOpening" | "mayMove" | "openingNotice">
  & Pick<LeavingValues, "left" | "leaving" | "landed">
  & StayingLineValues
  & Pick<TrashedNoteValues, "trashed" | "restoreTrashed" | "restoringTrashed" | "keptOpen">;

export function useFileBrowserValue(deps: FileBrowserValueDeps): FileBrowser {
  const {
    options, answerOp, applyPluginNoteWrite, archive, archiveMany, beside, busy, clipboard, closeBeside, collapseAll,
    conflict, contextId, contextMoves, copyManyTo, copyShareLink, copyTo, createDrawing,
    createFolder, createLinkedNote, createNote, createUntitled, deselect, destinationFolders, destroy, destroyMany,
    discard, discardLocalCopies, dismissToast, download, workspaceExport, imageExport,
    duplicate, editor, encryptedElsewhere, ensureListing, expanded, flushAutosave, keepMine,
    deviceNames, linkPaths, notePathsIndexed, listings, loadImage, loadNoteIcon, loading, mayShare, mirrorStatus, move, moveDestinations,
    moveMany, moveToContext, navigations, notice, unreadable, didntOpen, notFound, offline, onExternalWrite, onSaved, openBeside, openLinkPaths,
    opening, paste, pending, probeNotePath, olderEdits, readFormResponses, readNotePaths, readRaw, rename, renamed, resolveWith,
    restoreMany, resumeContextMove, retractFormResponse, revokeShare, save, say, openSearchResult, search, select,
    selectedPath, setClipboard, setCollaborationDraft, setCollaborationOwned,
    setCollaborationState, setDraft, focusTitle, setTitleCaret, titleEdit, titleFocus, setScope,
    setShareCollecting, setSharePreviewTitle,
    setShareSlug, setVisibility, macSharing, share, shares, said, stayingLine, storeImage, submitForm, toasts,
    toggleFolder, updateFormResponse, updateStorageLayout, useTheirs, voteForm, iconOf, setIcon, suggestIcon,
    addBuiltInFolder, folderJobs, setFolderJob, prefetch, prefetchShown, left, leaving, landed, trashed, restoreTrashed, restoringTrashed, keptOpen, moveFolder,
    placeFolder, setFolderSort, archiveOpens, checkingOpening, mayMove, openingNotice,
  } = deps;

  const counts = olderEdits === undefined ? offline.counts : (offline.ownCounts ?? offline.counts);
  const lines = useMemo((): readonly ToastSpec[] => {
    const line = noticeLine(said, selectedPath !== null && opensAsDocument(selectedPath));
    // What went wrong takes the line from what was done before it.
    if (line !== null && said?.kind === "problem") return [line];
    const now = [
      ...(line === null ? [] : [line]),
      ...toasts,
      // Beside the messages about what was done, whose place it is.
      ...(checkingOpening === null ? [] : [{ id: "checking-who", message: checkingOpening }]),
    ];
    return now.length > 0 || stayingLine === null ? now : [stayingLine];
  }, [checkingOpening, said, selectedPath, stayingLine, toasts]);

  const macAsleep = useMacAsleep(options.device);
  const macReach = useMacReach(options.device);
  return useMemo(
    () => ({
      canEdit: options.canEdit,
      onThisMac: options.device !== undefined && !("asleep" in options.device),
      onAMac: options.device !== undefined,
      notesDoor: options.device,
      macAsleep,
      macReach,
      iconOf,
      setIcon,
      suggestIcon,
      addBuiltInFolder,
      folderJobs,
      setFolderJob,
      moveFolder,
      placeFolder,
      setFolderSort,
      submitForm,
      loadImage,
      ...(offline.reachability !== "offline" && loadNoteIcon ? { loadNoteIcon } : {}),
      storeImage,
      readFormResponses,
      voteForm,
      updateFormResponse,
      retractFormResponse,
      readOnlyReason: options.readOnlyReason,
      contextId,
      loading,
      busy,
      listings,
      expanded,
      toggleFolder,
      collapseAll,
      selectedPath,
      opening,
      left,
      leaving,
      landed,
      trashed,
      restoreTrashed,
      restoringTrashed,
      keptOpen,
      select,
      prefetch,
      prefetchShown,
      navigations,
      renamed,
      deselect,
      openBeside,
      closeBeside,
      beside,
      search,
      openSearchResult,
      editor,
      setDraft,
      setCollaborationOwned,
      setCollaborationDraft,
      setCollaborationState,
      save,
      onExternalWrite,
      onSaved,
      applyPluginNoteWrite,
      flushAutosave,
      discardLocalCopies,
      encryptedElsewhere,
      useTheirs,
      keepMine,
      conflict,
      resolveWith,
      discard,
      sync: {
        reachability: offline.reachability,
        counts: pending.countsWithFields?.(counts) ?? counts,
        ...(pending.fieldFor ? { hasWaitingFields: true } : {}),
        ...(olderEdits === undefined ? {} : { older: olderEdits.rows.length, olderUnchecked: olderEdits.unchecked }),
        ownCounts: offline.ownCounts,
        ready: offline.ready,
        durable: offline.durable,
        conditionalWrite: options.conditionalWrite,
        stuckPaths: [
          ...pending.conflicted,
          ...opsOf(offline.outbox)
            .filter((op) => op.state !== "pending")
            .map((op) => describeOp(op)),
        ],
        ...(mirrorStatus === undefined ? {} : { mirror: mirrorStatus }),
      },
      pending,
      answerOp,
      olderEdits,
      notice,
      unreadable,
      didntOpen,
      notFound,
      toasts: lines,
      openingNotice,
      archiveOpens,
      mayMove,
      say,
      dismissToast,
      clipboard,
      copy: (path: string) => setClipboard(put("copy", path)),
      cut: (path: string) => setClipboard(put("cut", path)),
      paste,
      copyTo,
      createNote,
      createLinkedNote,
      readNotePaths,
      createDrawing,
      createFolder,
      createUntitled,
      rename,
      move,
      moveDestinations,
      destinationFolders,
      moveToContext,
      contextMoves,
      resumeContextMove,
      duplicate,
      download,
      workspaceExport,
      imageExport,
      archive,
      destroy,
      moveMany,
      copyManyTo,
      archiveMany,
      restoreMany,
      destroyMany,
      setVisibility,
     
      setScope,
      openLinkPaths,
      deviceNames,
      linkPaths,
      notePathsIndexed,
      updateStorageLayout: options.isOwner === true && options.device === undefined ? updateStorageLayout : undefined,
      // A control that cannot work is a control that is not drawn. All three
      // have to hold: the manifest is broken, this is the owner, and this
      // console can act.
      // Both derived in `../capabilities`, not here. Inline, each was
      // unreachable by any test — dropping the `isOwner` half of either failed
      // nothing across 1476 checks, and `canSetVisibility` is the capability
      // the console's one real authorization defect was about.
      canSetVisibility: canSetVisibility({
        canEdit: options.canEdit,
        isOwner: options.isOwner === true,
      }),
      canShare: mayShare,
      macSharing,
      // A real console always has one. See `canDownload` in `browser.ts` for
      // why this is a capability rather than a permission.
      canDownload: true,
      copyShareLink,
      shares,
      share,
      revokeShare,
      setShareSlug,
      setShareCollecting,
      setSharePreviewTitle,
      ensureListing,
      probeNotePath,
      readRaw,
      titleEdit,
      setTitleCaret,
      titleFocus,
      focusTitle,
    }),
    [
      options.device,
      macSharing,
      macAsleep,
      macReach,
      titleEdit,
      setTitleCaret,
      titleFocus,
      focusTitle,
      submitForm,
      loadImage,
      loadNoteIcon,
      storeImage,
      readFormResponses,
      voteForm,
      updateFormResponse,
      retractFormResponse,
      archive,
      busy,
      clipboard,
      contextId,
      copyTo,
      createFolder,
      createNote,
      createLinkedNote,
      readNotePaths,
      createDrawing,
      createUntitled,
      destroy,
      moveMany,
      copyManyTo,
      archiveMany,
      restoreMany,
      destroyMany,
      discard,
      discardLocalCopies,
      encryptedElsewhere,
      dismissToast,
      download,
      workspaceExport,
      imageExport,
      duplicate,
      editor,
      expanded,
      conflict,
      flushAutosave,
      keepMine,
      deviceNames,
      linkPaths,
      notePathsIndexed,
      listings,
      loading,
      move,
      moveDestinations,
      destinationFolders,
      moveToContext,
      contextMoves,
      resumeContextMove,
      notice,
      unreadable,
      didntOpen,
      notFound,
      mirrorStatus,
      offline.counts,
      offline.ownCounts,
      olderEdits,
      offline.durable,
      offline.outbox,
      offline.reachability,
      offline.ready,
      pending,
      answerOp,
      options.canEdit,
      options.conditionalWrite,
      options.isOwner,
      options.readOnlyReason,
      paste,
      rename,
      updateStorageLayout,
      resolveWith,
      save,
      applyPluginNoteWrite,
      search,
      openSearchResult,
      select,
      prefetch,
      prefetchShown,
      navigations,
      renamed,
      deselect,
      openBeside,
      closeBeside,
      beside,
      selectedPath,
      opening,
      left,
      leaving,
      landed,
      trashed,
      restoreTrashed,
      restoringTrashed,
      keptOpen,
      setDraft,
      setCollaborationOwned,
      setCollaborationDraft,
      setVisibility,
     
      setScope,
      openLinkPaths,
      share,
      revokeShare,
      setShareSlug,
      setShareCollecting,
      lines,
      setSharePreviewTitle,
      copyShareLink,
      shares,
      mayShare,
      toggleFolder,
      collapseAll,
      useTheirs,
      ensureListing,
      probeNotePath,
      readRaw,
      iconOf,
      setIcon,
      suggestIcon,
      addBuiltInFolder,
      folderJobs,
      setFolderJob,
      moveFolder,
      placeFolder,
      setFolderSort,
      openingNotice,
      archiveOpens,
      mayMove,
    ],
  );
}
