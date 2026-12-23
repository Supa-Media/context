/**
 * Leaving a note that is being deleted, and coming back to it.
 *
 * Deleting the open note closes it on the press (Dev, 2026-12-22, reversing
 * design A of 2026-10-14, which kept it on screen dimmed with Restore): the
 * row goes, the next tab opens (the folder, on a phone), and one quiet line
 * offers Undo. The three ways a delete goes (`useDestroy`, a queued one in
 * `useCreateAndMove`, a batch in `useBatch`) share what is here:
 *
 *  - `leave` closes the open note when it is, or is inside, what was deleted,
 *    and tells the tab strip (`left`) so its place is kept;
 *  - `reopen` opens it again there, unless the person has gone on to something
 *    else since, which is not taken off their screen;
 *  - `quietLine` says one thing in the line, replacing whatever it said;
 *  - `bringBack` is Undo: pressed before the delete has landed it waits for
 *    it, then restores, so it is never refused for being quick.
 */
import { useCallback, useRef, useState } from "react";
import type { ToastSpec } from "../../../design/components/Toast";
import { baseName, displayName, isMarkdown, opensAsDocument, parentPath } from "../paths";
import { folderLabel } from "./copy";
import type { LeftNote } from "../browser/supportingTypes";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { BesideNoteValues } from "./useBesideNote";
import type { RunOperationValues } from "./useRunOperation";
import type { TrashedNoteValues } from "./useTrashedNote";

type LeavingDeps =
  & Pick<FileActionsValues, "restoreTrashEntry" | "workspaceId" | "workspaceGenerationRef">
  & Pick<
    BrowserStateValues,
    "autosave" | "dispatch" | "nextToastId" | "openRun" | "selectedPathRef" | "setOpening" | "setSelectedPath" | "setToasts"
  >
  & Pick<BesideNoteValues, "select">
  & Pick<RunOperationValues, "run">
  & Pick<TrashedNoteValues, "lookUpTrashed">;

/** The name the line gives something: a note's without its extension, a folder's without its sort number. */
export function lineName(path: string): string {
  const name = baseName(path);
  return opensAsDocument(path) ? displayName(name) : folderLabel(name);
}

export function useLeaving(deps: LeavingDeps) {
  const {
    autosave, dispatch, lookUpTrashed, nextToastId, openRun, restoreTrashEntry, run, select, selectedPathRef, setOpening,
    setSelectedPath, setToasts, workspaceGenerationRef, workspaceId,
  } = deps;
  const [left, setLeft] = useState<LeftNote | null>(null);
  /**
   * From a delete until the strip has said what opens instead (`landed`). The
   * address waits (`useNoteAddress`): "nothing open" written in between came
   * back as an instruction to close the note that had opened (2026-12-22).
   */
  const [leaving, setLeaving] = useState(false);
  /** Where leaving put the person, as opposed to where they went next. */
  const landedOn = useRef<string | null>(null);
  const landed = useCallback((path: string | null) => {
    landedOn.current = path;
    setLeaving(false);
  }, []);

  /** Close the open note when it is one of `paths`, or inside one; answers which note that was. */
  const leave = useCallback((paths: readonly string[]): string | null => {
    const open = selectedPathRef.current;
    if (open === null) return null;
    const going = paths.find((path) => open === path || open.startsWith(`${path}/`));
    if (going === undefined) return null;
    // Nothing more is written to a name the note has left.
    if (autosave.pending() === open) autosave.cancel();
    // A read still on its way for it must not open it again.
    openRun.current += 1;
    setOpening(null);
    landedOn.current = null;
    setSelectedPath(null);
    dispatch({ type: "closed" });
    setLeaving(true);
    setLeft({ path: open, folder: parentPath(going) });
    return open;
  }, [autosave, dispatch, openRun, selectedPathRef, setOpening, setSelectedPath]);

  const reopen = useCallback((path: string): boolean => {
    const at = selectedPathRef.current;
    if (at !== null && at !== landedOn.current) return false;
    return select(path);
  }, [select, selectedPathRef]);

  const quietLine = useCallback((line: Omit<ToastSpec, "id">): string => {
    nextToastId.current += 1;
    const id = `line-${nextToastId.current}`;
    setToasts([{ ...line, id }]);
    return id;
  }, [nextToastId, setToasts]);

  const unsay = useCallback(
    (id: string) => setToasts((current) => current.filter((toast) => toast.id !== id)),
    [setToasts],
  );

  /** What Undo ends with: the note back on screen, or a word that it is back. */
  const returned = useCallback((path: string, open: string | null) => {
    if (open === null || !reopen(open)) quietLine({ message: `Restored ${lineName(path)}` });
  }, [quietLine, reopen]);

  /**
   * Take `path` back out of the trash. `where` answers the trash key it went
   * to once the delete has landed, `"never left"` when it was refused, and
   * `null` when this device was not told (another tab got to it first).
   */
  const bringBack = useCallback(
    (path: string, open: string | null, where: () => Promise<string | null>) => {
      const epoch = workspaceGenerationRef.current.epoch;
      let trash: string | null = null;
      let line: string | null = null;
      const done = run(
        async () => {
          trash = await where();
          if (trash === NEVER_LEFT) return { touched: [path], drawn: true };
          trash ??= isMarkdown(path) ? ((await lookUpTrashed(path))?.trash ?? null) : null;
          if (trash === null) throw new Error("The trash does not hold it.");
          await restoreTrashEntry({ workspaceId: workspaceId!, from: trash, to: path });
          return { touched: [trash, path] };
        },
        undefined,
        () => {
          if (line !== null) unsay(line);
          returned(path, open);
        },
        {
          failed: () => {
            const again = trash;
            quietLine({
              icon: "bang",
              message: `Couldn't restore ${lineName(path)}`,
              action: "Try again",
              undo: () => bringBackRef.current(path, open, async () => again),
            });
          },
        },
      );
      line = quietLine({ message: `Restoring ${lineName(path)}` });
      const waiting = line;
      void done.then((ok) => {
        if (!ok && workspaceGenerationRef.current.epoch === epoch) unsay(waiting);
      });
    },
    [lookUpTrashed, quietLine, restoreTrashEntry, returned, run, unsay, workspaceGenerationRef, workspaceId],
  );
  const bringBackRef = useRef(bringBack);
  bringBackRef.current = bringBack;

  return { left, leaving, landed, leave, reopen, returned, quietLine, bringBack };
}

/** `bringBack`'s answer for a delete that was refused: there is nothing to restore. */
export const NEVER_LEFT = "never left";

export type LeavingValues = ReturnType<typeof useLeaving>;
