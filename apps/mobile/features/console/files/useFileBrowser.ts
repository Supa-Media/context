/**
 * The live file editor.
 *
 * Binds the pure modules in this folder to the Convex actions in
 * `apps/convex/functions/files.ts`. Everything interesting — the marker rule,
 * the conflict handling, what a paste turns into — lives in those modules and
 * is tested without a renderer; this is the wiring.
 *
 * Two things it does that are worth knowing about:
 *
 *  - **Listings are fetched per folder, and refreshed per folder.** Convex
 *    actions are not reactive (they cannot be — the data is in the customer's
 *    bucket, not in a Convex table), so there is no subscription to lean on.
 *    After a change, only the folders that change touched are refetched, which
 *    is what stops an expanded tree from collapsing and reloading itself every
 *    time somebody renames a file.
 *  - **Structural changes are drawn immediately.** Pending renames overlay
 *    live listings until storage and a confirming listing settle them. Reads
 *    of their destination wait for the move rather than opening a missing file.
 */

import type { FileBrowser } from "./browser";
import { isDirty } from "./editor";
import type { FileBrowserOptions } from "./fileBrowser/types";
import { useFileActions } from "./fileBrowser/useFileActions";
import { useFolderIcons } from "./fileBrowser/useFolderIcons";
import { useRootIcons } from "./fileBrowser/useRootIcons";
import { useBuiltInFolders } from "./fileBrowser/useBuiltInFolders";
import { useBrowserState } from "./fileBrowser/useBrowserState";
import { useWritesAndImages } from "./fileBrowser/useWritesAndImages";
import { useOfflineQueue } from "./fileBrowser/useOfflineQueue";
import { useNoteReads } from "./fileBrowser/useNoteReads";
import { useListings } from "./fileBrowser/useListings";
import { useMacLive } from "./fileBrowser/useMacLive";
import { useFollowMoves } from "./fileBrowser/useFollowMoves";
import { useOpenNote } from "./fileBrowser/useOpenNote";
import { useTrashedNote } from "./fileBrowser/useTrashedNote";
import { useBesideNote } from "./fileBrowser/useBesideNote";
import { useRunOperation } from "./fileBrowser/useRunOperation";
import { useSaving } from "./fileBrowser/useSaving";
import { useStayingLine } from "./fileBrowser/useStayingLine";
import { useUnsavedWords } from "./fileBrowser/useUnsavedWords";
import { useConflictsAndDrafts } from "./fileBrowser/useConflictsAndDrafts";
import { useQueuedOps } from "./fileBrowser/useQueuedOps";
import { useOpeningNotice } from "./fileBrowser/useOpeningNotice";
import { useLeaving } from "./fileBrowser/useLeaving";
import { useCreateAndMove } from "./fileBrowser/useCreateAndMove";
import { useNoteCreate } from "./fileBrowser/useNoteCreate";
import { useContextMoves } from "./fileBrowser/useContextMoves";
import { useRowCommands } from "./fileBrowser/useRowCommands";
import { useBatch } from "./fileBrowser/useBatch";
import { useDevicePictures } from "./fileBrowser/useDevicePictures";
import { useMacSharing } from "./fileBrowser/useMacSharing";
import { useVisibility } from "./fileBrowser/useVisibility";
import { useShares } from "./fileBrowser/useShares";
import { useShareScope } from "./fileBrowser/useShareScope";
import { usePendingOps } from "./fileBrowser/usePendingOps";
import { useOlderEdits } from "./fileBrowser/useOlderEdits";
import { useLinkedTitle } from "./fileBrowser/useLinkedTitle";
import { useMoveAcross } from "./fileBrowser/useMoveAcross";
import { useFolderJobs } from "./fileBrowser/useFolderJobs";
import { useFileBrowserValue } from "./fileBrowser/useFileBrowserValue";

export { INSTANT_OPEN_MS, OPERATION_TIMEOUT_MS } from "./fileBrowser/timing";

/*
  The hook is a sequence of parts, each in its own file under `fileBrowser/`,
  called here in the order the code inside them used to run in this one
  function. That order is load-bearing: it is the order React sees the hooks
  in, and each part is handed everything the parts before it declared (the
  same values, not copies), which is all the code in it closes over.

  One declaration moved rather than just changing file: `listingsRef`, which
  used to sit near the end and was read, from callbacks, by code above it.
  It is now declared straight after `listings` in `useOfflineQueue`; see the
  comment there.
*/
export function useFileBrowser(options: FileBrowserOptions): FileBrowser {
  // First, because the file actions below move folders and must tell it so.
  const folderIcons = useFolderIcons(options);
  const bound = {
    options,
    ...useFileActions({ options, folderIcons }),
    iconOf: folderIcons.iconOf,
    setIcon: folderIcons.setIcon,
    suggestIcon: folderIcons.suggestIcon,
  };
  const withBrowserState = { ...bound, ...useBrowserState(bound.workspaceGenerationRef) };
  const withWritesAndImages = { ...withBrowserState, ...useWritesAndImages(withBrowserState) };
  const withQueue = { ...withWritesAndImages, ...useOfflineQueue(withWritesAndImages) };
  // Pictures shown and pasted offline, now that the queue exists.
  const withOfflineQueue = { ...withQueue, ...useDevicePictures(withQueue) };
  const withNoteReads = { ...withOfflineQueue, ...useNoteReads(withOfflineQueue) };
  const withListings = { ...withNoteReads, ...useListings(withNoteReads) };
  // "Add a folder" needs the listings to refresh the root, and nothing after it.
  const withBuiltInFolders = { ...withListings, ...useBuiltInFolders(withListings) };
  const withOpenNote = { ...withBuiltInFolders, ...useOpenNote(withBuiltInFolders) };
  // The open note in the trash, kept on screen with Restore.
  const withTrashed = { ...withOpenNote, ...useTrashedNote(withOpenNote) };
  // A workspace on a Mac, read again when it changes: it sends no listings of its own.
  useMacLive(withTrashed);
  // A move of the open note made anywhere else: the editor follows it.
  useFollowMoves(withTrashed);
  // The peek's loan of the editor; its `select` and `deselect` replace the ones above for every part after.
  const withBeside = { ...withTrashed, ...useBesideNote(withTrashed) };
  const withRunOperation = { ...withBeside, ...useRunOperation(withBeside) };
  // Words whose save failed after their note was left: kept, and saved again.
  const withUnsavedWords = { ...withRunOperation, ...useUnsavedWords(withRunOperation) };
  const withSaving = { ...withUnsavedWords, ...useSaving(withUnsavedWords) };
  const withConflictsAndDrafts = { ...withSaving, ...useConflictsAndDrafts(withSaving) };
  const withQueuedOps = { ...withConflictsAndDrafts, ...useQueuedOps(withConflictsAndDrafts) };
  // Asked before a copy, a move or an archive that would let somebody new open something.
  const withOpeningNotice = { ...withQueuedOps, ...useOpeningNotice(withQueuedOps) };
  // What a delete leaves, its line, and Undo's way back.
  const withLeaving = { ...withOpeningNotice, ...useLeaving(withOpeningNotice) };
  const withCreateAndMove = { ...withLeaving, ...useCreateAndMove(withLeaving) };
  const withNoteCreate = { ...withCreateAndMove, ...useNoteCreate(withCreateAndMove) };
  const withContextMoves = { ...withNoteCreate, ...useContextMoves(withNoteCreate) };
  const withRowCommands = { ...withContextMoves, ...useRowCommands(withContextMoves) };
  // Move, when a computer keeps one of the two workspaces.
  const withMoveAcross = { ...withRowCommands, ...useMoveAcross(withRowCommands) };
  const withBatch = { ...withMoveAcross, ...useBatch(withMoveAcross) };
  const withVisibility = { ...withBatch, ...useVisibility(withBatch), ...useMacSharing(withBatch) };
  const withShares = { ...withVisibility, ...useShares(withVisibility) };
  const withShareScope = { ...withShares, ...useShareScope(withShares) };
  const withPendingOps = { ...withShareScope, ...usePendingOps(withShareScope) };
  const withOlderEdits = { ...withPendingOps, ...useOlderEdits(withPendingOps) };
  const withLinkedTitle = { ...withOlderEdits, ...useLinkedTitle(withOlderEdits) };
  // Built-in folders draw their job's icon, and folders move among their siblings.
  const withFolderJobs = { ...withLinkedTitle, ...useFolderJobs(withLinkedTitle) };
  // A top-level folder that still draws nothing is given an icon from its name, once.
  useRootIcons(withFolderJobs);
  return useFileBrowserValue({ ...withFolderJobs, ...useStayingLine(withFolderJobs) });
}

/** Exported for the editor's unsaved-changes guard in the pane. */
export { isDirty };
