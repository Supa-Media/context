import type { LocalNotes } from "@context/desktop-bridge";
import { loadChunk } from "../../../app/lazyChunk";
import type { DeviceActions } from "./deviceActions";

/**
 * The code for workspaces on a Mac, fetched by whoever has one. Most people don't, and the first load has no room for
 * what they will never run (`scripts/web-first-load-budget.mjs`).
 */
type Code = typeof import("./deviceCode");
let held: Promise<Code> | undefined;

export function deviceCode(): Promise<Code> {
  held ??= process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? loadChunk(() => import("./deviceCode"))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      Promise.resolve(require("./deviceCode") as Code);
  // A failed fetch is tried again by the next press, never remembered.
  held.catch(() => { held = undefined; });
  return held;
}

/** Every action by name: typed against the whole set, so one that is added has to be named here too. */
const NAMES: Record<keyof DeviceActions, true> = {
  moveEntry: true, archiveEntry: true, trashEntry: true, restoreTrashEntry: true, exportAccessAction: true,
  listOldCopiesAction: true, readOldCopiesAction: true, readMessagesLogAction: true, listChatLedgersAction: true,
  readChatLedgerAction: true, readBotStores: true, exportImageReader: true, loadNoteIcon: true, readNoteImage: true,
  storeNoteImageAction: true, openFile: true, readRemoteImageAction: true, readEmojiAction: true,
  submitFormAction: true, voteFormAction: true, updateSubmissionAction: true, retractSubmissionAction: true,
  startContextMoveAction: true, resumeContextMoveAction: true, dismissContextMoveMutation: true,
  setNoteVisibility: true, setNoteGroupAction: true, setFolderGroupAction: true, setDirectoryVisibility: true,
  updateStorageLayoutAction: true, listFiles: true, readNote: true, readNotesAction: true, notePathsAction: true,
  searchContext: true, writeNote: true, createDirectory: true, undoNewFolder: true, copyEntry: true,
  duplicateEntry: true,
};

/** `deviceActions`, whose code arrives with the first thing asked of it. */
export function deviceActionsLater(...args: [workspace: string, localNotes: LocalNotes, moved: (from: string, to: string) => void, owner: boolean]): DeviceActions {
  let made: Promise<DeviceActions> | undefined;
  const actions = () => {
    made ??= deviceCode().then((code) => code.deviceActions(...args));
    made.catch(() => { made = undefined; });
    return made;
  };
  // Fetched while there is a connection, so the notes open without one later.
  deviceCode().catch(() => {});
  type Any = (...given: unknown[]) => unknown;
  const later = (name: string): Any => async (...given) => ((await actions()) as unknown as Record<string, Any>)[name]!(...given);
  return {
    ...Object.fromEntries(Object.keys(NAMES).map((name) => [name, later(name)])),
    // The one that answers at once, with a reader that then waits.
    exportImageReader: (...given: unknown[]) => async (...asked: unknown[]) =>
      await (((await actions()).exportImageReader as Any)(...given) as Any)(...asked),
  } as unknown as DeviceActions;
}
