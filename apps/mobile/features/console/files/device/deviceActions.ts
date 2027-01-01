/**
 * Everything `useFileActions` answers, for a workspace hosted on this Mac.
 *
 * Typed against the whole set, so an action added to the cloud's list does not
 * compile until somebody decides what it does here. What the Mac cannot do yet
 * says so in one line. None of it reaches the control plane: the names and
 * words of a local workspace stay on the Mac, and who a place is open to is
 * kept by id (`macSharing.ts`).
 */
import { ConvexError } from "convex/values";
import type { FileActionsValues } from "../fileBrowser/useFileActions";
import { dataUrlFor } from "../imageBytes";
import { saveFile } from "../saveFile";
import { baseName } from "../paths";
import { deviceFileType, leafOf, pastedName } from "./deviceBytes";
import { deviceFiles, type DrawnWith } from "./deviceFiles";
import { NOT_ON_THIS_MAC } from "./deviceWords";
import type { NotesDoor } from "./notesDoor";
import { macSharing, sharingWords } from "./macSharing";

/** What `useFileActions` keeps for either kind of workspace. */
type Held = "moved" | "workspaceId" | "workspaceGenerationRef" | "saidRef" | "slug" | "imageCache";
export type DeviceActions = Omit<FileActionsValues, Held>;

/** What the cloud takes for a pasted picture. */
const LARGEST_PICTURE = 5_000_000;

const refuse = async (): Promise<never> => {
  throw new ConvexError({ code: "NOT_AVAILABLE", message: NOT_ON_THIS_MAC });
};

export function deviceActions(
  workspace: string,
  localNotes: NotesDoor,
  moved: (from: string, to: string) => void,
  owner = true,
  looked?: (looks: DrawnWith) => void,
): DeviceActions {
  const { readFile, readAttached, keepAttached, arrangeRows: _order, sortFolder: _sort, setIcon: _icon, answerForm, ...files } = deviceFiles(workspace, localNotes, owner, looked);
  /** A picture or a file a note names, or `null` when it is not here. */
  const attached = async (target: string, signal?: AbortSignal) => {
    const leaf = leafOf(target);
    return await readAttached(leaf, signal).then((bytes) => ({ bytes, type: deviceFileType(leaf) }), () => null);
  };
  const drawn = async (target: string, kinds: RegExp) => {
    const found = await attached(target);
    return found === null || !kinds.test(found.type) ? null : dataUrlFor(found.bytes, found.type);
  };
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
    exportImageReader: () => async (_note: string, leaf: string, signal?: AbortSignal) => {
      const found = await attached(leaf, signal);
      return found === null ? null : new Blob([found.bytes], { type: found.type });
    },

    // Pictures and files in notes are kept on the Mac, beside the notes that name them.
    loadNoteIcon: async (_note: string, leaf: string) => await drawn(leaf, /^image\/(png|jpeg|webp|gif)$/),
    readNoteImage: async (_workspace: unknown, _note: string, leaf: string) => await drawn(leaf, /^(image|audio)\//),
    storeNoteImageAction: async ({ bytes, contentType }: { bytes: ArrayBuffer; contentType: string }) => {
      const leaf = await pastedName(bytes, contentType);
      if (leaf === null || bytes.byteLength === 0) throw new ConvexError({ code: "PATH_INVALID", message: "That isn't a picture Context can keep." });
      if (bytes.byteLength > LARGEST_PICTURE) throw new ConvexError({ code: "CONTENT_TOO_LARGE", message: "That picture is over 5 MB." });
      await keepAttached(leaf, bytes);
      return { leaf };
    },
    openFile: async (path: string) => {
      const name = baseName(path);
      if (!saveFile(name, new Uint8Array(await readFile({ path })), deviceFileType(name))) return `Open ${name} on a computer.`;
      return `${name} is in your downloads.`;
    },
    // Another site's picture is fetched by Context Cloud, which would learn what a note here names.
    readRemoteImageAction: refuse,
    readEmojiAction: refuse,

    submitFormAction: answerForm("submit"),
    voteFormAction: answerForm("vote"),
    updateSubmissionAction: answerForm("update"),
    retractSubmissionAction: answerForm("retract"),
    startContextMoveAction: refuse,
    resumeContextMoveAction: refuse,
    dismissContextMoveMutation: refuse,
    setNoteVisibility: setTier,
    setDirectoryVisibility: setTier,
    updateStorageLayoutAction: refuse,
  } satisfies Record<keyof DeviceActions, unknown>;
  // Convex's own action types carry extras (branded ids, `withOptimisticUpdate`) that no caller here reads.
  return actions as unknown as DeviceActions;
}
