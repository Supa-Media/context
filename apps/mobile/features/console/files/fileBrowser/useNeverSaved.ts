/**
 * Deleting or archiving a new note before its first save has reached the server.
 *
 * A new note is on this device only until that save (`unsentNotes.ts`), so the server had nothing to move: it said
 * "That file does not exist.", the row came back, and words typed a moment ago were reported as not saved (Dev2,
 * 2026-12-30). Words in it are saved first, so the trash or the archive has them and Undo brings them back; one nobody
 * wrote in is dropped, as leaving it does.
 */
import { useCallback } from "react";
import { keepable } from "../../../offline/keptNew";
import { toFileError } from "../browser";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { OfflineQueueValues } from "./useOfflineQueue";
import { isBlankNewNote } from "./unsentNotes";

type NeverSavedDeps =
  & Pick<FileActionsValues, "workspaceId" | "writeNote">
  & Pick<BrowserStateValues, "editorRef" | "unsentCreates">
  & Pick<OfflineQueueValues, "offlineRef">;

/** How often, and how many times, a first save already on its way is looked at. */
const LOOK_MS = 250;
const LOOKS = 40;

export function useNeverSaved({ editorRef, offlineRef, unsentCreates, workspaceId, writeNote }: NeverSavedDeps) {
  /** Drop the new note open at `path` if nobody wrote in it. Answers whether that was all there was to do. */
  const dropBlank = useCallback((path: string, close: () => void): boolean => {
    const unsent = unsentCreates.current.get(path);
    const shown = editorRef.current;
    if (unsent === undefined || unsent.sending === true || shown.path !== path || !isBlankNewNote(path, shown.draft)) return false;
    close();
    unsentCreates.current.delete(path);
    unsent.discard();
    offlineRef.current.forgetDraft(path);
    return true;
  }, [editorRef, offlineRef, unsentCreates]);

  /**
   * Called on the press, while the editor still holds the words. What it answers is run before the note is moved: it
   * saves a note at `path`, or the open one inside it, that no save has made yet, and says whether it did.
   */
  const firstSave = useCallback((path: string) => {
    const shown = editorRef.current;
    const at = shown.path?.startsWith(`${path}/`) === true ? shown.path : path;
    const typed = shown.path === at ? shown.draft : undefined;
    return async (): Promise<boolean> => {
      const notes = unsentCreates.current;
      const unsent = notes.get(at);
      for (let look = 0; unsent?.sending === true && notes.get(at) === unsent && look < LOOKS; look += 1) {
        await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
      }
      // It landed: an ordinary note now.
      if (notes.get(at) !== unsent) return false;
      const kept = await offlineRef.current.savedDraft(at).catch(() => null);
      const text = typed ?? kept?.text ?? unsent?.sent;
      if (text === undefined) return false;
      if (unsent === undefined && (kept === null || kept.baseEtag !== null || !keepable(at, kept.text))) return false;
      // What it opens with again if this is refused.
      if (unsent !== undefined) unsent.sent = text;
      try {
        await writeNote({ workspaceId: workspaceId!, path: at, text });
      } catch (error) {
        // Left by an earlier tab and stored after all. Never for one this tab made: the name is somebody else's note.
        if (unsent === undefined && toFileError(error).code === "CONFLICT") return false;
        throw error;
      }
      notes.delete(at);
      unsent?.landed();
      offlineRef.current.forgetDraft(at);
      return true;
    };
  }, [editorRef, offlineRef, unsentCreates, workspaceId, writeNote]);

  return { dropBlank, firstSave };
}

export type NeverSavedValues = ReturnType<typeof useNeverSaved>;
