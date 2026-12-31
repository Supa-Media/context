/**
 * The Convex actions and mutations this hook binds, the context it binds them to,
 * and the image cache that sits between them.
 *
 * Part of `useFileBrowser`, moved out of that file verbatim. The facade calls
 * each part in the order the code used to run, so every hook is still called
 * in the same order with the same dependency lists; what a part reads from an
 * earlier one arrives in `deps`, and is the same value the code closed over
 * before.
 */
import { useCallback, useEffect, useMemo, useRef } from "react";
import { readFolderListing } from "@context/sdk/noteDirectory";
import { ConvexError } from "convex/values";
import { treeUrl } from "../../../offline/gatewayTree";
import { postWithGrant } from "../../../offline/folderTransport";
import { useAction, useConvex, useMutation } from "convex/react";
import { useWriteNote } from "../useWriteNote";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import type { FileBrowserOptions } from "./types";
import type { FolderIconsValues } from "./useFolderIcons";
import { useObjectMoves } from "../useObjectMoves";
import { NOTE_VISIBILITY_FLAG, visibilityThroughObject } from "../objectNoteVisibility";
import { useFlag } from "../../../flags/useFlag";
import { objectServes } from "./objectServes";
import { visibleNotePaths } from "./visibleNotePaths";
import { listOneFolder } from "./folderListing";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../../placeholderData";
import { movePage } from "../../home/phoneHistory";
import { appSearchUrl, searchThroughGateway } from "../../search/gatewaySearch";
import { gatewayNoteIcon, noteFiles } from "../gatewayNoteIcon";
import { noteReadUrl, readNoteThroughGateway } from "../gatewayNoteRead";
import { useReadNoteImage } from "../useReadNoteImage";
import { useReadNotes } from "../useReadNotes";
import { setMockReader } from "../mockFrame/host";
import { collectBotStores } from "../botStoresDownload";
import { gatewayOriginFrom } from "../../../meetings/gateway";
import { deviceActionsLater } from "../device/deviceCodeEntry";

type FileActionsDeps = { options: FileBrowserOptions; folderIcons: FolderIconsValues };

function useCloudFileActions(deps: FileActionsDeps) {
  const { options, folderIcons } = deps;
  const { moved: iconMoved } = folderIcons;

  const workspaceId = options.workspaceId as Id<"workspaces"> | null;
  const onDevice = options.device !== undefined;
  // What follows a file to its new path: its folder's icon, and the phone's ‹.
  const moved = useCallback(
    (from: string, to: string) => {
      iconMoved(from, to);
      movePage(from, to, workspaceId);
    },
    [iconMoved, workspaceId],
  );
  const workspaceGenerationRef = useRef({ workspaceId, epoch: 0 });
  if (workspaceGenerationRef.current.workspaceId !== workspaceId) {
    workspaceGenerationRef.current = { workspaceId, epoch: workspaceGenerationRef.current.epoch + 1 };
  }
  const slug = options.slug ?? null;

  // The same Cloudflare tree as the live socket, including the first load.
  const mintGrant = useConsoleGrant();
  const minter = useRef(mintGrant);
  minter.current = mintGrant;
  // Read through a ref: `listFiles` keeps one identity for the context's whole
  // life, because the root load re-runs (and resets the tree) whenever it changes.
  const convexClient = useConvex();
  const convex = useRef(convexClient);
  convex.current = convexClient;
  const listFilesAction = useAction(api.functions.files.listFiles);
  const listFiles = useCallback<typeof listFilesAction>(
    async (args) => {
      const url = treeUrl(MCP_ENDPOINT);
      if (url && typeof globalThis.fetch === "function") {
        const mint = minter.current;
        const page = await readFolderListing(args.path, async (body) => {
          const reply = await postWithGrant({
            url, body: JSON.stringify(body), retainDenial: true,
            token: async refresh => (await mint({ workspaceId: args.workspaceId }, refresh)).accessToken,
          });
          if (reply?.status === 401 || reply?.status === 403) {
            throw new ConvexError({ code: "FORBIDDEN", message: "You can't open this folder." });
          }
          return reply;
        }).catch((error: unknown) => {
          if (error instanceof ConvexError) throw error;
          // An incomplete or stale server answer cannot authorize the device's copy.
          throw new ConvexError({ code: "SYNCING", message: "This folder is still catching up. Try again in a moment." });
        });
        if (page !== null) return page;
      }
      return await listOneFolder(args, {
        objectServes,
        fromTree: async (treeArgs) => await convex.current.query(api.functions.nodesListing.listFolder, treeArgs),
        fromAction: listFilesAction,
      });
    },
    [listFilesAction],
  );
  const readNoteAction = useAction(api.functions.files.readNote);
  const readNotesAction = useReadNotes();
  /*
    A note is opened by the gateway, read in its workspace's object by the one copy of the editing-history engine
    (`gatewayNoteRead.ts`, Dev2 2026-11-11). The control plane's `readNote` answers only what the gateway hands back
    to it: a workspace not on its object yet, a picture, a Tex note, an old address to follow.
  */
  // Read through a ref, so `readNote` keeps one identity: effects that list it (`useOfflineQueue`) must not re-run
  // because a grant minter or a name was rebuilt.
  const noteReading = useRef({ readNoteAction, mintGrant, slug, workspaceId });
  noteReading.current = { readNoteAction, mintGrant, slug, workspaceId };
  const readNote = useCallback<typeof readNoteAction>(async (args) => {
    const now = noteReading.current;
    const url = typeof globalThis.fetch === "function" ? noteReadUrl(MCP_ENDPOINT, args.workspaceId === now.workspaceId ? now.slug : null) : null;
    if (url !== null) {
      const answer = await readNoteThroughGateway({
        url,
        token: async (refresh) => (await now.mintGrant({ workspaceId: args.workspaceId }, refresh)).accessToken,
        path: args.path,
      });
      if (answer !== null) return answer as Awaited<ReturnType<typeof readNoteAction>>;
    }
    return await now.readNoteAction(args);
  }, []);
  /*
    A `![[name.html]]` live mock is read the way any note this reader may open is read: by this signed-in read, in
    the app. Only its text reaches the sandbox frame, never the session (`mockFrame/host.ts`). A refusal or a missing
    file is `null`, and the editor shows the named gap.
  */
  useEffect(() => {
    if (workspaceId === null || onDevice) return undefined;
    return setMockReader(async (path) => {
      const note = await readNote({ workspaceId, path }).catch(() => null);
      return note !== null && typeof note.text === "string" && note.encrypted !== true ? note.text : null;
    });
  }, [onDevice, readNote, workspaceId]);
  // The workspace search is read-only. The palette handles a failed request
  // using its device copy, without forwarding the query to another service.
  const searchContext = useCallback(
    async (query: string, prefix?: string) => {
      const url = appSearchUrl(MCP_ENDPOINT);
      if (url === null || slug === null || workspaceId === null) throw new Error("Search unavailable");
      const answer = await searchThroughGateway({
        url,
        token: async (refresh) => (await mintGrant({ workspaceId }, refresh)).accessToken,
        query,
        slug,
        ...(prefix === undefined ? {} : { prefix }),
      });
      if (answer === null) throw new Error("Search unavailable");
      return answer;
    },
    [workspaceId, mintGrant, slug],
  );
  const legacyPaths = useAction(api.functions.files.notePaths);
  const notePathsAction = useCallback<typeof legacyPaths>(async (args) => {
    const mint = minter.current;
    const paths = await visibleNotePaths({
      url: treeUrl(MCP_ENDPOINT), withSheets: args.withSheets === true,
      token: async refresh => (await mint({ workspaceId: args.workspaceId }, refresh)).accessToken,
    });
    return paths === null ? legacyPaths(args) : { kind: "notePaths" as const, paths };
  }, [legacyPaths]);
  const exportAccessAction = useAction(api.functions.exportAccess.exportAccess);
  const listOldCopiesAction = useAction(api.functions.oldCopies.listForExport);
  const readOldCopiesAction = useAction(api.functions.oldCopies.readForExport);
  const readMessagesLogAction = useAction(api.functions.messagesExport.readLogForExport);
  const readChatLedgerAction = useAction(api.functions.texLedgerExport.readChatLedgerForExport);
  const listChatLedgersAction = useAction(api.functions.texLedgerExport.listChatLedgersForExport);
  // The bots' own chats, for the whole workspace's download, from the gateway (`botStoresDownload.ts`).
  const readBotStores = useCallback(
    (id: Id<"workspaces">, signal?: AbortSignal) =>
      collectBotStores({ signal, origin: gatewayOriginFrom(MCP_ENDPOINT), slug: id === workspaceId ? slug : null, mint: async (refresh) => (await mintGrant({ workspaceId: id }, refresh)).accessToken }),
    [mintGrant, slug, workspaceId],
  );
  // Keep the reader and its picture cache scoped to this download and workspace.
  const exportImageReader = useCallback((id: Id<"workspaces">) => {
    return noteFiles(MCP_ENDPOINT, async (refresh) => (await mintGrant({ workspaceId: id }, refresh)).accessToken)?.read ?? (async () => null);
  }, [mintGrant]);
  const writeNote = useWriteNote();
  const submitFormAction = useAction(api.functions.forms.submitForm);
  const storeNoteImageAction = useAction(api.functions.files.storeNoteImage);
  const loadNoteIcon = useMemo(() => workspaceId === null ? undefined : gatewayNoteIcon(
    MCP_ENDPOINT, async (refresh) => (await mintGrant({ workspaceId }, refresh)).accessToken,
  ), [workspaceId, mintGrant]);
  const readNoteImage = useReadNoteImage(useAction(api.functions.files.readNoteImage));
  const readRemoteImageAction = useAction(api.functions.files.readRemoteImage);
  const readEmojiAction = useAction(api.functions.emoji.read);
  /**
   * Every image this session has already fetched, by workspace and key.
   *
   * A ref rather than state: nothing re-renders when it changes — the `<img>`
   * that asked is handed the src directly — and a state update per image would
   * re-render the whole browser once per picture in the note.
   */
  const imageCache = useRef(new Map<string, string>());
  const voteFormAction = useAction(api.functions.forms.voteForm);
  const updateSubmissionAction = useAction(api.functions.forms.updateSubmission);
  const retractSubmissionAction = useAction(api.functions.forms.retractSubmission);
  const createDirectory = useAction(api.functions.files.createDirectory);
  const undoNewFolder = useAction(api.functions.folders.undoNewFolder);
  /*
    The four actions that put a folder somewhere else are wrapped here, once,
    so the icon follows the folder on screen whichever caller moved it: rename,
    move, undo, a batch, and an offline replay all come through these. The
    server remaps the icon in the bucket (`folderIcons.cjs`), and this keeps the
    screen in step without a second read. A failed call moves nothing and
    rethrows, as the bare action does.
  */
  // Moves, archives, trash and restore go to the workspace's object, and to Convex where it leaves them (`useObjectMoves`).
  // Each file operation is addressed to its workspace by name, where that is the workspace on screen.
  const slugOf = useCallback((id: string) => (id === workspaceId ? slug : null), [workspaceId, slug]);
  // What the gateway added for the person to the last change's answer: `useRunOperation` shows it and takes it away.
  const saidRef = useRef<string | null>(null);
  const onSaid = useCallback((line: string) => { saidRef.current = line; }, []);
  const objectMoves = useObjectMoves(slugOf, onSaid);
  const moveEntryAction = useAction(api.functions.files.moveEntry);
  const moveEntry = useCallback<typeof moveEntryAction>(
    async (args) => {
      const result =
        await objectMoves.move(args.workspaceId, {
          from: args.from,
          to: args.to,
          ...(args.expectedEtag === undefined ? {} : { expectedEtag: args.expectedEtag }),
          ...(args.followHeading === true ? { followHeading: true } : {}),
        }, () => moveEntryAction(args));
      moved(args.from, args.to);
      return result;
    },
    [moveEntryAction, moved, objectMoves],
  );
  const startContextMoveAction = useAction(api.functions.contextMoves.startContextMove);
  const resumeContextMoveAction = useAction(api.functions.contextMoves.resumeContextMove);
  const dismissContextMoveMutation = useMutation(api.functions.contextMoves.dismissContextMove);
  // Copy and Duplicate of a note go to the gateway too, which makes the copy and the object adopts it; a folder, or
  // anything else the gateway leaves to Convex, takes the action.
  const copyEntryAction = useAction(api.functions.files.copyEntry);
  const copyEntry = useCallback<typeof copyEntryAction>(
    (args) => objectMoves.copy(args.workspaceId, { from: args.from, to: args.to }, () => copyEntryAction(args)),
    [copyEntryAction, objectMoves],
  );
  const duplicateEntryAction = useAction(api.functions.files.duplicateEntry);
  const duplicateEntry = useCallback<typeof duplicateEntryAction>(
    (args) => objectMoves.duplicate(args.workspaceId, { path: args.path }, () => duplicateEntryAction(args)),
    [duplicateEntryAction, objectMoves],
  );
  // Archive, trash and restore are moves too: the answer says where the folder went.
  const archiveEntryAction = useAction(api.functions.files.archiveEntry);
  const archiveEntry = useCallback<typeof archiveEntryAction>(
    async (args) => {
      const result = await objectMoves.archive(args.workspaceId, {
        path: args.path,
        ...(args.expectedEtag === undefined ? {} : { expectedEtag: args.expectedEtag }),
      }, () => archiveEntryAction(args));
      moved(args.path, result.to);
      return result;
    },
    [archiveEntryAction, moved, objectMoves],
  );
  /*
    Trash and restore go to the workspace's object through the gateway, and to
    the Convex action when it does not serve the workspace, or when the gateway
    cannot answer. A refusal from the gateway is thrown as the
    action's own refusal, so it is not retried against Convex.
  */
  const trashEntryAction = useAction(api.functions.files.trashEntry);
  const trashEntry = useCallback<typeof trashEntryAction>(
    async (args) => {
      const result =
        await objectMoves.trash(args.workspaceId, {
          path: args.path,
          ...(args.expectedEtag === undefined ? {} : { expectedEtag: args.expectedEtag }),
        }, () => trashEntryAction(args));
      moved(args.path, result.to);
      return result;
    },
    [moved, objectMoves, trashEntryAction],
  );
  const restoreTrashEntryAction = useAction(api.functions.files.restoreTrashEntry);
  const restoreTrashEntry = useCallback<typeof restoreTrashEntryAction>(
    async (args) => {
      const result =
        await objectMoves.restore(args.workspaceId, { from: args.from, to: args.to }, () => restoreTrashEntryAction(args));
      moved(args.from, args.to);
      return result;
    },
    [moved, objectMoves, restoreTrashEntryAction],
  );
  // A note's visibility goes to the object through the gateway when the flag is on, and to the Convex action otherwise
  // or when the object does not decide (`objectNoteVisibility.ts`); a refusal from the object is thrown, not retried.
  const setNoteVisibilityAction = useAction(api.functions.files.setNoteVisibility);
  const noteVisibilityOn = useFlag(NOTE_VISIBILITY_FLAG);
  const setNoteVisibility = useMemo<typeof setNoteVisibilityAction>(
    () =>
      visibilityThroughObject({
        flagOn: noteVisibilityOn,
        object: objectMoves.visibility,
        action: setNoteVisibilityAction,
      }),
    [noteVisibilityOn, objectMoves, setNoteVisibilityAction],
  );
  const setNoteGroupAction = useAction(api.functions.files.setNoteGroup);
  const setFolderGroupAction = useAction(api.functions.files.setFolderGroup);
  const setDirectoryVisibility = useAction(api.functions.files.setDirectoryVisibility);
  const updateStorageLayoutAction = useAction(api.functions.files.updateStorageLayout);

  return {
    workspaceId, moved, workspaceGenerationRef, saidRef, slug, listFiles, readNote, readNotesAction, searchContext, notePathsAction,
    writeNote, submitFormAction, storeNoteImageAction, loadNoteIcon, readNoteImage, readRemoteImageAction, readEmojiAction, imageCache, exportAccessAction,
    listOldCopiesAction, readOldCopiesAction, readMessagesLogAction, readChatLedgerAction, listChatLedgersAction, readBotStores, exportImageReader,
    voteFormAction, updateSubmissionAction, retractSubmissionAction, createDirectory, undoNewFolder, moveEntry,
    startContextMoveAction, resumeContextMoveAction, dismissContextMoveMutation,
    copyEntry, duplicateEntry, archiveEntry, trashEntry, restoreTrashEntry, setNoteVisibility,
    setNoteGroupAction, setFolderGroupAction, setDirectoryVisibility,
    updateStorageLayoutAction,
    /** Opens a file that is not text, and says what became of it. Only a workspace on a Mac can, so far. */
    openFile: undefined as ((path: string) => Promise<string>) | undefined,
  };
}

export type FileActionsValues = ReturnType<typeof useCloudFileActions>;

/** The same actions, answered by the Mac app for a workspace hosted on this Mac (`device/deviceActions.ts`). */
export function useFileActions(deps: FileActionsDeps): FileActionsValues {
  const cloud = useCloudFileActions(deps);
  const { device, isOwner } = deps.options;
  const { moved, workspaceId } = cloud;
  const local = useMemo(
    () => (device === undefined || workspaceId === null ? null : deviceActionsLater(workspaceId, device, moved, isOwner === true)),
    [device, isOwner, moved, workspaceId],
  );
  // The live mocks of a note, read where the note is; the cloud's own reader stands aside above.
  useEffect(() => {
    if (local === null || workspaceId === null) return undefined;
    return setMockReader(async (path) => (await local.readNote({ workspaceId, path }).catch(() => null))?.text ?? null);
  }, [local, workspaceId]);
  return local === null ? cloud : { ...cloud, ...local };
}
