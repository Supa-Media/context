/**
 * Moving an entry into another context, and the moves already under way.
 *
 * Part of `useFileBrowser`, moved out of that file verbatim. The facade calls
 * each part in the order the code used to run, so every hook is still called
 * in the same order with the same dependency lists; what a part reads from an
 * earlier one arrives in `deps`, and is the same value the code closed over
 * before.
 */
/* eslint-disable react-hooks/exhaustive-deps -- Every dependency list in this
   file was moved unchanged from `useFileBrowser.ts`, where the rule accepted
   it. What it reports here is refs, state setters and `dispatch` that now
   arrive through `deps` instead of from a `useRef`, `useState` or `useReducer`
   in the same function, so the rule can no longer see they are stable. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import type { ContextMoveProgress } from "../browser";
import { baseName, isMarkdown, joinPath } from "../paths";
import { foldersToRefresh } from "../tree";
import type { FileBrowserOptions } from "./types";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { ListingsValues } from "./useListings";
import type { OfflineQueueValues } from "./useOfflineQueue";
import type { RunOperationValues } from "./useRunOperation";
import type { LeavingValues } from "./useLeaving";
import { useMoveAcross } from "./useMoveAcross";
import { useUnfinishedMoves } from "./useUnfinishedMoves";
import { useQueryWhileSignedIn } from "../../useQueryWhileSignedIn";

type ContextMovesDeps =
  & { options: FileBrowserOptions }
  & Pick<
    FileActionsValues,
    | "dismissContextMoveMutation"
    | "listFiles"
    | "resumeContextMoveAction"
    | "startContextMoveAction"
    | "workspaceId"
  >
  & Pick<BrowserStateValues, "dispatch" | "drawRemoval" | "said" | "selectedPath" | "setNotice" | "setSelectedPath" | "toasts">
  & Pick<OfflineQueueValues, "listingsRef" | "offline">
  & Pick<LeavingValues, "quietLine">
  & Pick<ListingsValues, "refresh">
  & Pick<RunOperationValues, "run">;

/** How long a move under way may go without a word before its row is drawn again. Every pass writes one. */
const MOVE_QUIET_MS = 15 * 60_000;

export function useContextMoves(deps: ContextMovesDeps) {
  const {
    options, dismissContextMoveMutation, dispatch, drawRemoval, listFiles, listingsRef, refresh,
    resumeContextMoveAction, run, selectedPath, setNotice, setSelectedPath, startContextMoveAction,
    workspaceId,
  } = deps;

  /* ------------------------------------------------------------------ */
  /*                     moving into another context                      */
  /* ------------------------------------------------------------------ */

  /**
   * Whose contexts this person may send something to.
   *
   * Gated on owning the context they are standing in, which is the *source*
   * half of the rule `functions/contextMoves.ts` enforces. The caller has
   * already filtered the list by what they may write at the far end.
   */
  const moveDestinations = useMemo(
    () =>
      options.isOwner === true
        ? (options.destinations ?? []).filter((destination) => destination.id !== workspaceId && (options.device === undefined || destination.local !== true))
        : [],
    [options.destinations, options.device, options.isOwner, workspaceId],
  );

  const { foldersAcross, moveNote } = useMoveAcross();
  /** Whether a computer keeps this workspace or that one, so the move is a note at a time. */
  const crosses = useCallback(
    (contextId: string) => options.device !== undefined || options.destinations?.find((one) => one.id === contextId)?.local === true,
    [options.destinations, options.device],
  );

  /**
   * One folder's folders in another context: the same `listFiles` the tree
   * reads this context with, under the caller's clearance there.
   */
  const destinationFolders = useCallback(
    async (contextId: string, folder: string) => {
      const listing = crosses(contextId)
        ? await foldersAcross(contextId, folder, options.device === undefined)
        : await listFiles({ workspaceId: contextId as Id<"workspaces">, path: folder });
      return {
        folders: listing.entries.filter((entry) => entry.kind === "folder").map((entry) => entry.path),
        truncated: listing.truncated,
      };
    },
    [crosses, foldersAcross, listFiles, options.device],
  );

  /**
   * The moves out of this context, as the dialog and the pane read them.
   *
   * Owner-only on the server too, so this subscribes only where the rail
   * already says they own it — a query that would be refused is a permanent
   * error state on every paint.
   */
  const moveRows = useQueryWhileSignedIn(
    api.functions.contextMoves.listContextMoves,
    options.isOwner === true && options.device === undefined && workspaceId !== null ? { workspaceId } : "skip",
  );

  const contextMoves: readonly ContextMoveProgress[] = useMemo(() => {
    const named = new Map((options.destinations ?? []).map((one) => [one.id, one.label]));
    return (moveRows ?? []).map((row) => ({
      id: row.moveId,
      from: row.from,
      to: row.to,
      // The id is a poor label and a deliberate one: a context this person can
      // no longer see must not have its name re-printed from a stale row.
      destination: named.get(row.destinationWorkspaceId) ?? row.destinationWorkspaceId,
      status: row.status,
      objects: row.movedObjects,
      skipped: row.skipped,
      ...(row.error === undefined ? {} : { error: row.error }),
      resumable: row.resumable === true,
    }));
  }, [moveRows, options.destinations]);
  const contextMovesRef = useRef(contextMoves);
  contextMovesRef.current = contextMoves;

  /*
    A MOVE THAT FINISHED SOMEWHERE ELSE STILL HAS TO SHOW UP HERE.

    Every other operation reloads the tree inside `run`, because it is over by
    the time `run` returns. This one is not: the press starts a job, the last
    batch lands seconds or minutes later in a scheduled action, and nothing on
    this device is waiting on it. Without this the folder it came out of keeps
    drawing notes the bucket no longer has, until something else happens to
    reload it.

    Keyed on the transition rather than on the row, so a completed move sitting
    in the list for its day does not re-refresh on every paint.
  */
  const settledMoves = useRef(new Set<string>());
  const [checkedMoves, recheckMoves] = useState(0);
  /** Rows taken off the tree on the press, until their move settles. */
  const leaving = useRef(new Map<string, ReturnType<typeof drawRemoval>>());
  const settleRow = useCallback((move: ContextMoveProgress) => {
    const row = leaving.current.get(move.id);
    leaving.current.delete(move.id);
    // Anything that stayed is drawn again; the refresh beside this says what it is.
    if (move.status === "complete" && move.skipped.length === 0) row?.landed();
    else row?.refused();
  }, []);
  // The overlays went with the workspace they were drawn over.
  useEffect(() => {
    leaving.current.clear();
  }, [workspaceId]);
  useEffect(() => {
    /*
      A move under way keeps its row off the tree however it got that way: the
      press, Try again on one that stopped, or a page opened while it runs. It
      is unsettled again too, or a retry that lands would refresh nothing.

      Only while the server is heard from: one that died without failing stays
      `moving` for good, and its notes, still here, must not look deleted.
    */
    let quietAt = Infinity;
    for (const row of moveRows ?? []) {
      if (row.status !== "moving") continue;
      settledMoves.current.delete(row.moveId);
      const quiet = row.updatedAt + MOVE_QUIET_MS;
      if (quiet <= Date.now()) {
        leaving.current.get(row.moveId)?.refused();
        leaving.current.delete(row.moveId);
        continue;
      }
      quietAt = Math.min(quietAt, quiet);
      if (!leaving.current.has(row.moveId)) leaving.current.set(row.moveId, drawRemoval(row.from));
    }
    const recheck = quietAt === Infinity ? undefined : setTimeout(() => recheckMoves((n) => n + 1), quietAt - Date.now());
    const stop = () => clearTimeout(recheck);
    const done = contextMoves.filter((move) => move.status !== "moving");
    const fresh = done.filter((move) => !settledMoves.current.has(move.id));
    for (const move of done) settledMoves.current.add(move.id);
    if (fresh.length === 0) return stop;
    for (const move of fresh) {
      settleRow(move);
      // `cascadeFrom` as well as the parent, because what moved was often a
      // folder: its own listing and every loaded listing beneath it describe a
      // subtree that is not there any more. The parent alone takes the row out
      // of the tree and leaves those behind, which is the state a reopened
      // breadcrumb draws from.
      void refresh(
        foldersToRefresh([move.from], {
          cascadeFrom: move.from,
          loaded: Object.keys(listingsRef.current),
        }),
      );
    }
    return stop;
  }, [checkedMoves, contextMoves, drawRemoval, moveRows, refresh, settleRow]);

  const moveToContext = useCallback(
    (path: string, contextId: string, destinationFolder: string) => {
      const destination = moveDestinations.find((one) => one.id === contextId);
      if (destination === undefined) {
        return setNotice("You can only move things into a workspace you can write to.");
      }
      const to = joinPath(destinationFolder, baseName(path));
      const across = crosses(contextId);
      if (across && !isMarkdown(path)) {
        return setNotice("Only notes can move to or from a computer so far, one at a time.");
      }
      const row = drawRemoval(path);
      if (across) {
        void run(async () => {
          const left = await moveNote(destination.local === true ? workspaceId! : contextId, { workspaceId: workspaceId!, path }, { workspaceId: contextId, path: to });
          return { touched: [path], ...(left === null ? {} : { problem: `Moved to ${destination.label}. Not moved with it: ${left}.` }) };
        }, row.refused, row.landed, { doing: "move" });
      } else void run(async () => {
        const { moveId } = await startContextMoveAction({
          sourceWorkspaceId: workspaceId!,
          from: path,
          destinationWorkspaceId: contextId as Id<"workspaces">,
          to,
        });
        // The subscription can hear of the move first, and has drawn it itself.
        if (leaving.current.has(moveId)) row.refused();
        else leaving.current.set(moveId, row);
        const settled = contextMovesRef.current.find((move) => move.id === moveId && move.status !== "moving");
        if (settled !== undefined) settleRow(settled);
        // No message: the row leaving the tree is what says it.
        return { touched: [path] };
      }, row.refused, undefined, { doing: "move", leaving: path });
      if (selectedPath !== null && (selectedPath === path || selectedPath.startsWith(`${path}/`))) {
        setSelectedPath(null);
        dispatch({ type: "closed" });
      }
    },
    [crosses, drawRemoval, moveDestinations, moveNote, run, selectedPath, settleRow, startContextMoveAction, workspaceId],
  );

  /** Try again, pressed. */
  const resumeContextMove = useCallback(
    (id: string) => {
      void run(async () => {
        await resumeContextMoveAction({ moveId: id as Id<"contextMoves"> });
        // No message: the notice goes and the row leaves the tree again, as on the first press.
        return { touched: [] };
      });
    },
    [resumeContextMoveAction, run],
  );

  /**
   * Record that the outcome has been read, so the row stops being listed.
   *
   * Outside `run`, because it touches no file and has nothing to say. Swallowed on failure: what a lost write costs is
   * hearing the line once more.
   */
  const dismissContextMove = useCallback(
    (id: string) => {
      void dismissContextMoveMutation({ moveId: id as Id<"contextMoves"> }).catch(() => {});
    },
    [dismissContextMoveMutation],
  );

  const unfinishedMoves = useUnfinishedMoves({ ...deps, contextMoves, dismissContextMove, resumeContextMove });

  return { moveDestinations, destinationFolders, contextMoves, moveToContext, resumeContextMove, unfinishedMoves };
}

export type ContextMovesValues = ReturnType<typeof useContextMoves>;
