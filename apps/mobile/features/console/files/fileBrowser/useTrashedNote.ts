/**
 * A note in the trash, on screen: read-only, with one line saying so and
 * Restore beside it (`noteEditor/trashed.tsx`).
 *
 * Two ways in. Somebody else deleted the note being read, which
 * `useFollowMoves` sees as the note leaving its folder and asks Convex about
 * (`trashedNotes.trashedNote`): it stays, so the reader keeps their place. Or
 * a note was opened by an address that outlived it (a reload on `?note=`),
 * shown with the text the trash holds (`trashedNotes.readTrashedNote`) instead
 * of "That file does not exist" (`openMissing`). A person's own delete is
 * neither: it closes the note, with Undo (`useLeaving`).
 *
 * The state belongs to one path, and goes the moment the editor is on another
 * note. While it holds, the autosave writes nothing for that path
 * (`useSaving`): a write there would put the note back at its old name behind
 * the trash's back. What was on screen is kept, typed words included, and
 * Restore carries them back with the note.
 */
import { requestMirrorRefresh } from "../../../offline/mirrorEvents";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAction, useConvex } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { toFileError } from "../browser";
import type { TrashedNote } from "../browser/supportingTypes";
import { parentPath } from "../paths";
import { raceTimeout } from "../../storage/timeout";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileBrowserOptions } from "./types";
import type { FileActionsValues } from "./useFileActions";
import type { ListingsValues } from "./useListings";
import type { OpenNoteValues } from "./useOpenNote";

/** How long Restore waits for the folder to list the note again before going on without it. */
export const RESTORE_LISTING_WAIT_MS = 5_000;

/** A trashed note opened by its address, whose text the trash could not give back. */
export const TRASHED_TEXT_UNAVAILABLE = "This note is in the trash. Restore it to read it here.";

type TrashedNoteDeps =
  & { options: FileBrowserOptions }
  & Pick<FileActionsValues, "restoreTrashEntry" | "workspaceId" | "workspaceGenerationRef">
  & Pick<BrowserStateValues, "autosave" | "dispatch" | "editor" | "setNotice" | "unsayNotice">
  & Pick<ListingsValues, "refresh">
  & Pick<OpenNoteValues, "openMissing" | "openNote">;

export function useTrashedNote(deps: TrashedNoteDeps) {
  const {
    autosave, dispatch, editor, openMissing, openNote, refresh, restoreTrashEntry, setNotice, unsayNotice, workspaceId,
    workspaceGenerationRef, options,
  } = deps;
  const onDevice = options.device !== undefined;
  const convex = useConvex();
  const readTrashedNote = useAction(api.functions.trashedNotes.readTrashedNote);
  const [trashed, setTrashed] = useState<TrashedNote | null>(null);
  const [restoringTrashed, setRestoring] = useState(false);
  /** Read from callbacks that outlive a render: the follow timer, the autosave. */
  const trashedRef = useRef(trashed);

  const markTrashed = useCallback((next: TrashedNote | null) => {
    trashedRef.current = next;
    setTrashed(next);
    // Nothing more is written to a name the note has left.
    if (next !== null && autosave.pending() === next.path) autosave.cancel();
  }, [autosave]);

  /**
   * The open note left its folder, and `useFollowMoves` is finding out where
   * it went. Until the editor moves on, its tab is not closed for being
   * missing from the listing: the answer is a new name, the trash, or a note
   * left on screen with a notice — never a page that vanished first.
   */
  const [held, setHeld] = useState<string | null>(null);
  const holdOpen = useCallback((path: string) => setHeld(path), []);

  /*
    Another note open, or none: the state was about the one that went. Also
    a context switch, which empties the editor.
  */
  useEffect(() => {
    if (trashedRef.current !== null && trashedRef.current.path !== editor.path) markTrashed(null);
    setHeld((current) => (current !== null && current !== editor.path ? null : current));
  }, [editor.path, markTrashed]);
  /** The open note its folder no longer lists, kept open on purpose. */
  const keptOpen = trashed?.path ?? held;

  /**
   * Where a note that just left its folder went, when that was the trash:
   * `null` for anything else (deleted for good, moved out of this person's
   * sight), and for a failed ask, which then reads as the old notice.
   */
  const lookUpTrashed = useCallback(
    async (path: string): Promise<Omit<TrashedNote, "path"> | null> => {
      // The trash of a workspace on this Mac is an ordinary folder, with nothing in the cloud to ask.
      if (workspaceId === null || onDevice) return null;
      try {
        return await convex.query(api.functions.trashedNotes.trashedNote, { workspaceId, path });
      } catch {
        return null;
      }
    },
    [convex, onDevice, workspaceId],
  );

  const restoreTrashed = useCallback(() => {
    const shown = trashedRef.current;
    if (shown === null || workspaceId === null || restoringTrashed) return;
    const epoch = workspaceGenerationRef.current.epoch;
    setRestoring(true);
    void (async () => {
      try {
        await restoreTrashEntry({ workspaceId, from: shown.trash, to: shown.path });
        requestMirrorRefresh(workspaceId, { own: true });
        /*
          Its folder listed again first: the tab strip closes a tab whose
          folder does not hold its note, and only the trashed state was
          keeping this one open.
        */
        await raceTimeout(refresh([parentPath(shown.path)]).catch(() => null), {
          ms: RESTORE_LISTING_WAIT_MS,
          schedule: (fn, ms) => setTimeout(fn, ms),
          cancel: (handle) => clearTimeout(handle),
        });
        if (workspaceGenerationRef.current.epoch !== epoch || trashedRef.current !== shown) return;
        markTrashed(null);
        unsayNotice(TRASHED_TEXT_UNAVAILABLE);
        // Read it back where it is now, keeping anything typed before it went.
        void openNote(shown.path, shown.path);
      } catch (error) {
        if (workspaceGenerationRef.current.epoch === epoch) setNotice(toFileError(error).message);
      } finally {
        if (workspaceGenerationRef.current.epoch === epoch) setRestoring(false);
      }
    })();
  }, [markTrashed, openNote, refresh, restoreTrashEntry, restoringTrashed, setNotice, unsayNotice, workspaceId, workspaceGenerationRef]);

  /*
    A note opened by an address that outlived it: in the trash, it opens
    there, read-only, with the text the trash holds; without it, quietly empty
    and saying so. `false` for anything else, which reads as not found.
  */
  const showTrashedInstead = useCallback(
    async (path: string, current: () => boolean): Promise<boolean> => {
      if (workspaceId === null) return false;
      const answer = await lookUpTrashed(path);
      if (answer === null || !current()) return false;
      const body = await readTrashedNote({ workspaceId, path }).catch(() => null);
      if (!current()) return true;
      dispatch({
        type: "opened",
        note: {
          path,
          text: body?.text ?? "",
          etag: "",
          visibility: "private",
          inherited: "private",
          exception: false,
          readOnly: true,
          ...(body?.encrypted === true ? { encrypted: true } : {}),
        },
      });
      markTrashed({ ...answer, path });
      if (body === null) setNotice(TRASHED_TEXT_UNAVAILABLE);
      return true;
    },
    [dispatch, lookUpTrashed, markTrashed, readTrashedNote, setNotice, workspaceId],
  );
  openMissing.current = showTrashedInstead;

  return {
    trashed, trashedRef, markTrashed, lookUpTrashed, restoreTrashed, restoringTrashed, holdOpen, keptOpen,
  };
}

export type TrashedNoteValues = ReturnType<typeof useTrashedNote>;
