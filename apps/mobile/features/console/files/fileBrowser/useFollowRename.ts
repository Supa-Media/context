/**
 * The open note, renamed: the editor keeps it under its new name. Part of
 * `useOpenNote`, which it shares `openNote` and `headedTo` with.
 */
/* eslint-disable react-hooks/exhaustive-deps -- As in `useOpenNote.ts`, where
   this list was written: what it reports is refs, state setters and `dispatch`
   that arrive through `deps`, so the rule can't see they are stable. */
import { useCallback, type MutableRefObject } from "react";
import { raceTimeout } from "../../storage/timeout";
import type { FileError } from "../types";
import type { EditorState } from "../editor";
import { retitled } from "../linkedTitle";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";

/** Writes words to a note no longer on screen. Answers what stopped it, or `null` once they are in the note. */
export type WriteHeld = (path: string, text: string, typed: TypedOn) => Promise<FileError | null>;

/** What words were typed on: the version, and what the note said, with its heading as a rename may since have made it. */
export interface TypedOn {
  etag: string | null;
  over: readonly string[];
}

export function typedOn(shown: Pick<EditorState, "etag" | "baseline">, from: string, to: string): TypedOn {
  const heading = retitled(from, to, shown.baseline);
  return { etag: shown.etag, over: heading === null ? [shown.baseline] : [shown.baseline, heading] };
}

type FollowRenameDeps =
  & Pick<FileActionsValues, "workspaceId" | "workspaceGenerationRef">
  & Pick<
    BrowserStateValues,
    "autosave" | "dispatch" | "editorRef" | "openRun" | "renamingRef" | "selectedPathRef" | "setSelectedPath" | "settleOpening"
  >
  & {
    openNote: (path: string, carriedFrom?: string) => Promise<void>;
    /** The note last asked for, while the editor may still hold the one before it. */
    headedTo: MutableRefObject<string | null>;
  };

export function useFollowRename(deps: FollowRenameDeps) {
  const {
    autosave, dispatch, editorRef, headedTo, openNote, openRun, renamingRef, selectedPathRef, setSelectedPath,
    settleOpening, workspaceId, workspaceGenerationRef,
  } = deps;

  /**
   * The open note, renamed: the editor goes on to its new name with what it is
   * holding. Not `select`, which is a navigation — it flushes the autosave to
   * the path the editor is on, which is the name the file just left, and opens
   * the bucket's copy over whatever was typed while the rename was in flight.
   * That was the rename "bugging out": the words typed after a title came back
   * as a second note at the old name, and vanished from the one on screen.
   */
  return useCallback(
    (from: string, to: string, prepare?: () => Promise<void>, onLeave?: WriteHeld): void => {
      if (workspaceId === null || editorRef.current.path !== from) return;
      const shown = editorRef.current;
      /*
        Somebody has gone to another note and it is still being read, so the
        editor holds this one for a moment longer. It takes its new name and
        nothing else: selecting it would bring them back, and a new `openRun`
        would drop the note they asked for (SUPA-341).
      */
      const next = headedTo.current;
      if (next !== null && next !== from && next !== to && selectedPathRef.current === next) {
        editorRef.current = { ...shown, path: to };
        dispatch({ type: "renamed", from, to });
        if (shown.draft !== shown.baseline) void onLeave?.(to, shown.draft, typedOn(shown, from, to));
        return;
      }
      const epoch = workspaceGenerationRef.current.epoch;
      const mine = ++openRun.current;
      // Identity follows the committed move immediately. Keep its content
      // until the canonical destination read can carry/rebase the draft.
      editorRef.current = { ...shown, path: to };
      dispatch({ type: "renamed", from, to });
      setSelectedPath(to);
      const hold = { path: to, held: shown.draft !== shown.baseline ? shown.draft : null };
      renamingRef.current = hold;
      void (async () => {
        try {
          if (prepare !== undefined) await raceTimeout(prepare(), {
            ms: 10_000,
            schedule: (fn, ms) => setTimeout(fn, ms),
            cancel: (handle) => clearTimeout(handle),
          });
          if (workspaceGenerationRef.current.epoch !== epoch || openRun.current !== mine) return;
          const reading = openNote(to, from);
          const readRun = openRun.current;
          const reread = await raceTimeout(reading, {
            ms: 10_000,
            schedule: (fn, ms) => setTimeout(fn, ms),
            cancel: (handle) => clearTimeout(handle),
          });
          if (reread.kind === "timeout" && workspaceGenerationRef.current.epoch === epoch && openRun.current === readRun) {
            // The move is committed; a lost confirmation read must not hold
            // all future typing or overwrite it if the old read answers later.
            openRun.current += 1;
            settleOpening(to);
          }
        } finally {
          if (workspaceGenerationRef.current.epoch === epoch) {
            if (renamingRef.current === hold) renamingRef.current = null;
            if (editorRef.current.path === to && editorRef.current.status === "dirty") autosave.edited(to);
            else if (editorRef.current.path !== to && hold.held !== null) void onLeave?.(to, hold.held, typedOn(shown, from, to));
          }
        }
      })();
    },
    [openNote, workspaceId, workspaceGenerationRef, autosave],
  );
}
