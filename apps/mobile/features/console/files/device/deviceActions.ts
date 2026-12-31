/**
 * Everything `useFileActions` answers, for a workspace hosted on this Mac.
 *
 * Typed against the whole set, so an action added to the cloud's list does not
 * compile until somebody decides what it does here. What the Mac cannot do yet
 * says so in one line. None of it reaches the control plane: the names and
 * words of a local workspace stay on the Mac, and who a place is open to is
 * kept by id (`macSharing.ts`).
 */
import type { LocalNotes } from "@context/desktop-bridge";
import { ConvexError } from "convex/values";
import type { FileActionsValues } from "../fileBrowser/useFileActions";
import { deviceFiles } from "./deviceFiles";
import { NOT_ON_THIS_MAC } from "./deviceWords";
import { macSharing, sharingWords } from "./macSharing";

/** What `useFileActions` keeps for either kind of workspace. */
type Held = "moved" | "workspaceId" | "workspaceGenerationRef" | "saidRef" | "slug" | "imageCache";
export type DeviceActions = Omit<FileActionsValues, Held>;

const refuse = async (): Promise<never> => {
  throw new ConvexError({ code: "NOT_AVAILABLE", message: NOT_ON_THIS_MAC });
};

export function deviceActions(
  workspace: string,
  localNotes: LocalNotes,
  moved: (from: string, to: string) => void,
  owner = true,
): DeviceActions {
  const files = deviceFiles(workspace, localNotes, owner);
  const sharing = macSharing(workspace, localNotes);
  const setTier = async ({ path, visibility, members }: { path: string; visibility: "private" | "team"; members?: boolean }) => {
    try {
      await sharing.setTier(path, visibility, members === true);
    } catch (error) {
      throw new ConvexError({ code: "STORAGE_FAILED", message: sharingWords(error) });
    }
  };
  /** A folder's icon and the phone's way back follow it, as they do in the cloud. */
  const following = <A, R extends { from: string; to: string }>(run: (args: A) => Promise<R>) => async (args: A) => {
    const result = await run(args);
    moved(result.from, result.to);
    return result;
  };
  const actions = {
    ...files,
    moveEntry: following(files.moveEntry),
    archiveEntry: following(files.archiveEntry),
    trashEntry: following(files.trashEntry),
    restoreTrashEntry: following(files.restoreTrashEntry),

    // A download is this Mac's notes and nothing else: no access list, and no chats are kept for a local workspace.
    exportAccessAction: async () => ({ mode: "paths" as const }),
    listOldCopiesAction: async () => [],
    readOldCopiesAction: async () => ({ kind: "notes" as const, results: [] }),
    readMessagesLogAction: async () => ({ objects: [], next: null }),
    listChatLedgersAction: async () => ({ chats: [] }),
    readChatLedgerAction: async () => ({ manifest: null, lines: [], next: null }),
    readBotStores: async () => ({ entries: [], short: false }),
    exportImageReader: () => async () => null,

    // Pictures: none are kept on the Mac yet, so there are none to draw.
    loadNoteIcon: undefined,
    readNoteImage: async () => null,
    readRemoteImageAction: refuse,
    readEmojiAction: refuse,
    storeNoteImageAction: refuse,

    submitFormAction: refuse,
    voteFormAction: refuse,
    updateSubmissionAction: refuse,
    retractSubmissionAction: refuse,
    startContextMoveAction: refuse,
    resumeContextMoveAction: refuse,
    dismissContextMoveMutation: refuse,
    setNoteVisibility: setTier,
    setNoteGroupAction: refuse,
    setFolderGroupAction: refuse,
    setDirectoryVisibility: setTier,
    updateStorageLayoutAction: refuse,
  } satisfies Record<keyof DeviceActions, unknown>;
  // Convex's own action types carry extras (branded ids, `withOptimisticUpdate`) that no caller here reads.
  return actions as unknown as DeviceActions;
}
