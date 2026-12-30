/**
 * Deleting or archiving a new note before its first save has reached the server.
 *
 * A new note is on this device only until that save (`unsentNotes.ts`), so the server had nothing to move: it said
 * "That file does not exist.", the row came back, and words typed a moment ago were reported as not saved (Dev2,
 * 2026-12-30). Words in it are saved first, so the trash or the archive has them and Undo brings them back; one nobody
 * wrote in is dropped, as leaving it does.
 */
import { useCallback, useRef } from "react";
import { ConvexError } from "convex/values";
import { keepable } from "../../../offline/keptNew";
import { toFileError } from "../browser";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { OfflineQueueValues } from "./useOfflineQueue";
import { isBlankNewNote } from "./unsentNotes";
import { isUntitled } from "../untitled";

type NeverSavedDeps =
  & Pick<FileActionsValues, "readNote" | "workspaceGenerationRef" | "workspaceId" | "writeNote">
  & Pick<BrowserStateValues, "editorRef" | "unsentCreates">
  & Pick<OfflineQueueValues, "kept" | "offlineRef">;

/** How often, and how many times, a first save already on its way is looked at: as long as the save itself is given. */
const LOOK_MS = 250;
const LOOKS = 120;

const notNow = () => new Error("That did not work. Try again.");

export function useNeverSaved(deps: NeverSavedDeps) {
  const { editorRef, kept: keptNotes, offlineRef, readNote, unsentCreates, workspaceGenerationRef, workspaceId, writeNote } = deps;

  const rows = useRef(keptNotes);
  rows.current = keptNotes;

  /** Drop the new note open at `path` if nobody wrote in it and no save of it went out. Answers whether that was all there was to do. */
  const dropBlank = useCallback((path: string, close: () => void = () => {}): boolean => {
    const unsent = unsentCreates.current.get(path);
    const shown = editorRef.current;
    if (unsent === undefined || unsent.sending === true || unsent.sent !== undefined || shown.path !== path || shown.etag !== null || !isBlankNewNote(path, shown.draft)) return false;
    close();
    unsentCreates.current.delete(path);
    unsent.discard();
    offlineRef.current.forgetDraft(path);
    return true;
  }, [editorRef, offlineRef, unsentCreates]);

  /**
   * Called on the press, while the editor still holds the words. What it answers is run before the note is moved: it
   * saves a note at `path`, or the open one inside it, that no save has made yet, and does nothing for any other. It
   * throws where the note could not be saved, or this device can't tell, and then nothing may be moved.
   */
  const firstSave = useCallback((path: string): (() => Promise<void>) => {
    const shown = editorRef.current;
    const inside = shown.path !== null && shown.path.startsWith(`${path}/`);
    const at = inside ? shown.path! : path;
    if (inside && dropBlank(at)) return async () => {};
    const notes = unsentCreates.current;
    const unsent = notes.get(at);
    // Open with a version, it was saved, whatever is still noted about it here.
    if ((shown.path === at && shown.etag !== null) || (unsent === undefined && !isUntitled(at))) return async () => {};
    const sent = unsent?.sent;
    const typed = shown.path === at ? shown.draft : undefined;
    // The device and the workspace of the press, wherever the person is by the time a save answers.
    const device = offlineRef.current;
    const epoch = workspaceGenerationRef.current.epoch;
    const here = () => workspaceGenerationRef.current.epoch === epoch;
    /** Whether the words stored there are ones this device sent, on the way to `text`: never somebody else's. */
    const ours = (stored: string, text: string) =>
      stored === text || stored === sent || (!isBlankNewNote(at, stored) && text.startsWith(stored.trimEnd()));
    /**
     * Written down now, for the note to open with again: the save that landed took the device's copy with it. Held to be
     * written down later where this device can't yet.
     */
    const keep = async (text: string, baseEtag: string | null) => {
      const draft = { path: at, text, baseEtag, savedAt: Date.now() };
      device.forgetDraft(at);
      device.rememberDraft(draft);
      await device.storeDraft(draft).catch(() => {});
    };
    /** Put `text` in the note this device saved there, over its version. A save still finishing may move that once. */
    const bring = async (text: string, stored: { text: string; etag: string }, tries = 3): Promise<void> => {
      if (stored.text === text) return;
      await keep(text, stored.etag);
      if (!ours(stored.text, text)) throw notNow();
      try {
        await writeNote({ workspaceId: workspaceId!, path: at, text, expectedEtag: stored.etag });
      } catch (error) {
        if (tries <= 1 || toFileError(error).code !== "CONFLICT") throw error;
        await bring(text, await readNote({ workspaceId: workspaceId!, path: at }), tries - 1);
      }
    };
    return async () => {
      const unanswered = unsent?.unanswered;
      for (let look = 0; here() && unsent?.sending === true && notes.get(at) === unsent; look += 1) {
        if (look === LOOKS) throw notNow();
        await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
      }
      // Its notes are put away with the workspace, which says nothing about whether the save landed.
      if (!here()) throw notNow();
      if (notes.get(at) !== unsent) {
        // It landed. Words typed while it was out are not in it.
        if (typed !== undefined && typed !== unsent?.sent) {
          // What landed is known where our own save made it. Otherwise it is asked, with the words down first.
          const { sent: text, storedAt: etag } = unsent ?? {};
          if (text !== undefined && etag !== undefined) await bring(typed, { text, etag });
          else {
            await keep(typed, null);
            await bring(typed, await readNote({ workspaceId: workspaceId!, path: at }));
          }
          device.forgetDraft(at);
        }
        rows.current.again();
        return;
      }
      // Sent, and never answered: it may yet land, and would bring the note back.
      if (unsent?.unanswered !== unanswered) throw notNow();
      const kept = await device.savedDraft(at).catch(() => null);
      const text = typed ?? kept?.text ?? unsent?.sent;
      if (text === undefined) return;
      if (unsent === undefined && (kept === null || kept.baseEtag !== null || !keepable(at, kept.text))) return;
      // What it opens with again if this is refused, and what a second press waits for.
      if (unsent !== undefined) Object.assign(unsent, { sent: text, sending: true });
      try {
        await writeNote({ workspaceId: workspaceId!, path: at, text });
      } catch (error) {
        const { code } = toFileError(error);
        // Missing is what a folder nobody may add to is called; it must not read as a note already gone.
        if (code === "FILE_NOT_FOUND") {
          throw unsent === undefined ? notNow() : new ConvexError({ code: "UNKNOWN", message: toFileError(unsent.refusal()).message });
        }
        if (code !== "CONFLICT") throw error;
        const stored = await readNote({ workspaceId: workspaceId!, path: at }).catch(() => null);
        if (stored === null) throw error;
        // Ours, saved after all with the answer lost, or somebody else's note under that name.
        if (!ours(stored.text, text)) {
          // One this tab never made: the note listed under that name is the one that was picked.
          if (unsent === undefined) return;
          throw error;
        }
        await bring(text, stored);
      } finally {
        if (unsent !== undefined) unsent.sending = false;
      }
      if (here() && notes.get(at) === unsent) {
        notes.delete(at);
        unsent?.landed();
      }
      device.forgetDraft(at);
      if (here()) rows.current.again();
    };
  }, [dropBlank, editorRef, offlineRef, readNote, unsentCreates, workspaceGenerationRef, workspaceId, writeNote]);

  return { dropBlank, firstSave };
}

export type NeverSavedValues = ReturnType<typeof useNeverSaved>;
