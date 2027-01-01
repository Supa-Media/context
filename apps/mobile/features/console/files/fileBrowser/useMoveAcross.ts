/**
 * The app's Move when a computer keeps one of the two workspaces: the folders there, and the move itself. The gateway
 * copies what is saved, so words typed a moment ago are saved first, as they are before a delete (`useDestroy.ts`).
 */
import { useCallback, type MutableRefObject } from "react";
import { ConvexError } from "convex/values";
import { MCP_ENDPOINT } from "../../placeholderData";
import { toFileError } from "../browser";
import { deviceCode } from "../device/deviceCodeEntry";
import { relayedNotes } from "../device/relayedNotes";
import type { EditorState } from "../editor";
import { baseName, isMarkdown, joinPath, parentPath } from "../paths";
import { useReach } from "../useReach";
import { leavingWords, writeLeavingWords } from "./leavingWords";
import { listFolder } from "./listFolder";
import { moveAcross } from "./moveAcross";
import type { BrowserStateValues } from "./useBrowserState";
import type { ContextMovesValues } from "./useContextMoves";
import type { FileActionsValues } from "./useFileActions";
import type { LeavingValues } from "./useLeaving";
import type { ListingsValues } from "./useListings";
import type { RowCommandsValues } from "./useRowCommands";
import type { RunOperationValues } from "./useRunOperation";

/** How often, and for how long, words typed live are waited for. */
const LOOK_MS = 200;
const LOOKS = 50;

/** One folder of another workspace, asked of the computer that keeps it when `local`. */
export function useFoldersAcross() {
  const reach = useReach();
  return useCallback(
    async (workspaceId: string, path: string, local: boolean) => {
      if (!local) return await listFolder({ reach, endpoint: MCP_ENDPOINT, workspaceId, path });
      const door = relayedNotes(MCP_ENDPOINT, (refresh) => reach.mint(workspaceId, refresh), globalThis.fetch);
      return await (await deviceCode()).deviceFiles(workspaceId, door).listFiles({ path });
    },
    [reach],
  );
}

const unsaved = () => new ConvexError({ code: "STORAGE_FAILED", message: "What you typed isn't saved yet, so nothing was moved. Try again in a moment." });
const isSaved = ({ status }: EditorState) => status === "clean" || status === "saved";

/**
 * Waits until the room has everything typed in the open note, which stays open until then. Going to another note, or
 * another workspace (`here`), stops what was still to be sent, so the move stops too.
 */
async function liveWordsSaved(editor: MutableRefObject<EditorState>, path: string, here: () => boolean): Promise<void> {
  for (let look = 0; ; look += 1) {
    if (look === LOOKS || !here() || editor.current.path !== path) throw unsaved();
    if (isSaved(editor.current)) return;
    await new Promise((go) => setTimeout(go, LOOK_MS));
  }
}

type MoveAcrossDeps =
  & Pick<ContextMovesValues, "crosses" | "moveDestinations" | "moveToContext">
  & Pick<BrowserStateValues, "collaborationPaths" | "drawRemoval" | "editorRef" | "setNotice">
  & Pick<LeavingValues, "leave" | "reopen">
  & Pick<ListingsValues, "refresh">
  & Pick<RowCommandsValues, "firstSave" | "writeHeld">
  & Pick<RunOperationValues, "run">
  & Pick<FileActionsValues, "workspaceGenerationRef" | "workspaceId">;

/** `moveToContext`, which goes this way when a computer keeps either end. */
export function useMoveAcross(deps: MoveAcrossDeps) {
  const {
    collaborationPaths, crosses, drawRemoval, editorRef, firstSave, leave, moveDestinations, moveToContext: inTheCloud, refresh, reopen, run,
    setNotice, workspaceGenerationRef, workspaceId, writeHeld,
  } = deps;
  const reach = useReach();
  const moveToContext = useCallback(
    (path: string, contextId: string, folder: string) => {
      const destination = moveDestinations.find((one) => one.id === contextId);
      if (destination === undefined || workspaceId === null || !crosses(contextId)) return inTheCloud(path, contextId, folder);
      if (!isMarkdown(path)) return setNotice("Only notes can move to or from a computer so far, one at a time.");
      const row = drawRemoval(path);
      const epoch = workspaceGenerationRef.current.epoch;
      let open: string | null = null;
      let why = "";
      void run(async () => {
        try {
          const live = editorRef.current.path === path && collaborationPaths.current.has(path);
          const typed = leavingWords(editorRef.current, path, collaborationPaths.current);
          const save = firstSave(path);
          // Words waiting for a choice or a connection are only on this device, and would be left out.
          if (!live && typed === null && editorRef.current.path === path && !isSaved(editorRef.current)) throw unsaved();
          if (live) await liveWordsSaved(editorRef, path, () => workspaceGenerationRef.current.epoch === epoch);
          open = leave([path]);
          await save();
          await writeLeavingWords(typed, writeHeld);
          const cloud = destination.local === true ? workspaceId : contextId;
          const left = await moveAcross(reach, MCP_ENDPOINT, cloud, { workspaceId, path }, { workspaceId: contextId, path: joinPath(folder, baseName(path)) });
          return { touched: [path], ...(left === null ? {} : { problem: `Moved to ${destination.label}. Not moved with it: ${left}.` }) };
        } catch (error) {
          why = toFileError(error).message;
          // It may have gone although no answer came: the row is drawn again from what is there now.
          void refresh([parentPath(path)]).catch(() => {});
          throw error;
        }
      }, row.refused, row.landed, {
        doing: "move",
        failed: () => {
          if (open !== null) reopen(open);
          setNotice(why);
        },
      });
    },
    [collaborationPaths, crosses, drawRemoval, editorRef, firstSave, inTheCloud, leave, moveDestinations, reach, refresh, reopen, run, setNotice, workspaceGenerationRef, workspaceId, writeHeld],
  );
  return { moveToContext };
}
