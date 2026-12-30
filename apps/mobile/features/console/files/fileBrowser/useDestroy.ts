/**
 * Moving one note or folder to the trash, online.
 *
 * Everything the person sees happens on the press: the row goes, the note
 * closes (`useLeaving`), and the line with Undo is up, its eight seconds
 * counted from there rather than from the bucket's answer. Refused, the row
 * and the note come back and the line says so, with Try again.
 */
import { useCallback, useRef } from "react";
import type { BrowserStateValues } from "./useBrowserState";
import type { CreateAndMoveValues } from "./useCreateAndMove";
import type { FileActionsValues } from "./useFileActions";
import type { FileBrowserOptions } from "./types";
import { NEVER_LEFT, lineName, type LeavingValues } from "./useLeaving";
import type { NeverSavedValues } from "./useNeverSaved";
import type { QueuedOpsValues } from "./useQueuedOps";
import type { RunOperationValues } from "./useRunOperation";
import { typedOn, type WriteHeld } from "./useFollowRename";
import type { UnsavedWordsValues } from "./useUnsavedWords";

type DestroyDeps =
  & { options: FileBrowserOptions }
  & Pick<FileActionsValues, "trashEntry" | "workspaceId">
  & Pick<BrowserStateValues, "collaborationPaths" | "drawRemoval" | "editorRef">
  & NeverSavedValues
  & Pick<CreateAndMoveValues, "queueRemovalOf">
  & Pick<LeavingValues, "bringBack" | "leave" | "quietLine" | "reopen">
  & Pick<QueuedOpsValues, "viaQueue">
  & Pick<RunOperationValues, "run">
  & Pick<UnsavedWordsValues, "dropWords">
  & {
    /** Writes text to a note that is not open, against the version it reads first (`useRowCommands`). */
    writeHeld: WriteHeld;
  };

export function useDestroy(deps: DestroyDeps) {
  const {
    bringBack, collaborationPaths, drawRemoval, dropBlank, dropWords, editorRef, firstSave, leave, options, queueRemovalOf, quietLine, reopen, run, trashEntry,
    viaQueue, workspaceId, writeHeld,
  } = deps;
  const destroyRef = useRef<(path: string) => void>(() => {});

  const destroy = useCallback(
    (path: string) => {
      if (viaQueue(path)) return queueRemovalOf(path, "trash");
      if (!options.canEdit || workspaceId === null) return;
      if (dropBlank(path, () => leave([path]))) return;
      /*
        Words typed a moment ago and not saved yet go into the note before it
        goes to the trash, so Undo (or Restore, weeks later) has them. A live
        note's words are its room's to save.
      */
      const shown = editorRef.current;
      const typed = shown.path !== null && (shown.path === path || shown.path.startsWith(`${path}/`)) && !shown.readOnly &&
          (shown.status === "dirty" || shown.status === "saving") && !collaborationPaths.current.has(shown.path)
        ? { path: shown.path, text: shown.draft, on: typedOn(shown, shown.path, shown.path) }
        : null;
      const save = firstSave(path);
      const open = leave([path]);
      const row = drawRemoval(path);
      let trash: string | null = null;
      let refused = false;
      let undone = false;
      const landed = run(
        async () => {
          await save();
          const unwritten = typed === null ? null : await writeHeld(typed.path, typed.text, typed.on);
          // The words stay with the note, which comes back with them. One that is gone already is the trash's to answer.
          if (unwritten !== null && unwritten.code !== "FILE_NOT_FOUND") throw new Error("The words could not be saved first.");
          trash = (await trashEntry({ workspaceId, path })).to;
          return { touched: [path, trash] };
        },
        row.refused,
        () => {
          row.landed();
          dropWords(path);
        },
        {
          doing: "delete",
          leaving: path,
          failed: () => {
            refused = true;
            // Undo was already asked for, and brings the note back itself.
            if (undone) return;
            if (open !== null) reopen(open);
            quietLine({
              icon: "bang",
              message: `Couldn't move ${lineName(path)} to trash`,
              action: "Try again",
              undo: () => destroyRef.current(path),
            });
          },
        },
      );
      quietLine({
        icon: "trash",
        message: `Moved ${lineName(path)} to trash`,
        undo: () => {
          undone = true;
          bringBack(path, open, async () => {
            await landed;
            return refused ? NEVER_LEFT : trash;
          });
        },
      });
    },
    [bringBack, collaborationPaths, drawRemoval, dropBlank, dropWords, editorRef, firstSave, leave, options.canEdit, queueRemovalOf, quietLine, reopen, run, trashEntry, viaQueue, workspaceId, writeHeld],
  );
  destroyRef.current = destroy;
  return destroy;
}
