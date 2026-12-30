/**
 * Moves into another workspace that did not finish, put right without being asked.
 *
 * One that stopped partway is picked up again by itself: it carries on where it stopped, so trying again is safe
 * (`functions/contextMoves.ts`). It goes on as whoever takes it up, so one a co-owner started, or that stopped because the
 * access it was started with has gone, waits for a press. Only when that keeps failing does a line ask for the person, and it stays, because half
 * a folder is in each place until the move is finished (Dev2, 2026-12-30).
 *
 * One that carried nothing, or that finished and left something behind, is said once, and put away on every device.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useSeen } from "../../../design/useSeen";
import type { ContextMoveProgress } from "../browser";
import { contextMoveLine } from "../contextMoveNotice";
import type { FileActionsValues } from "./useFileActions";
import type { BrowserStateValues } from "./useBrowserState";
import type { LeavingValues } from "./useLeaving";
import type { OfflineQueueValues } from "./useOfflineQueue";

/** Waits before each try at a move that stopped. After the last one fails, the person is told. */
export const RESUME_WAITS_MS = [5_000, 30_000, 120_000] as const;

/** Longer than a move's row takes to say it is moving again. */
const ROW_LAG_MS = 10_000;

type UnfinishedMovesDeps =
  & Pick<FileActionsValues, "resumeContextMoveAction" | "workspaceId">
  & Pick<BrowserStateValues, "said" | "toasts">
  & Pick<LeavingValues, "quietLine">
  & Pick<OfflineQueueValues, "offline">
  & {
    contextMoves: readonly ContextMoveProgress[];
    dismissContextMove: (id: string) => void;
    /** Try again, pressed. */
    resumeContextMove: (id: string) => void;
  };

export function useUnfinishedMoves(deps: UnfinishedMovesDeps): readonly ContextMoveProgress[] {
  const {
    contextMoves, dismissContextMove, offline, quietLine, resumeContextMove, resumeContextMoveAction, said, toasts, workspaceId,
  } = deps;
  /** Tries made at each move this visit. */
  const tries = useRef(new Map<string, number>());
  /** Moves already said, until they are under way again. */
  const told = useRef(new Set<string>());
  const [tried, setTried] = useState(0);
  const online = offline.reachability !== "offline";

  useEffect(() => {
    tries.current.clear();
    told.current.clear();
  }, [workspaceId]);

  const again = useCallback(async (id: string) => {
    tries.current.set(id, (tries.current.get(id) ?? 0) + 1);
    const goOn = () => setTried((count) => count + 1);
    // A move taken up again changes its row. A refusal leaves it as it was, so nothing else would say to go on, nor
    // would one that stopped again before its row was seen to move.
    await resumeContextMoveAction({ moveId: id as Id<"contextMoves"> }).then(() => void setTimeout(goOn, ROW_LAG_MS), goOn);
  }, [resumeContextMoveAction]);

  // The list is rebuilt on every draw, a keystroke's included. Only a move that changed may start its wait again.
  const latest = contextMoves.filter((move) => move.status === "failed" && move.objects > 0);
  const same = JSON.stringify(latest);
  const stopped = useMemo(() => latest, [same]);
  useEffect(() => {
    if (!online) return;
    const timers = stopped.flatMap((move) => {
      const wait = move.resumable !== true ? undefined : RESUME_WAITS_MS[tries.current.get(move.id) ?? 0];
      return wait === undefined ? [] : [setTimeout(() => void again(move.id), wait)];
    });
    return () => timers.forEach(clearTimeout);
  }, [again, online, stopped, tried]);

  const seen = useSeen();
  const quiet = said === null && toasts.length === 0;
  useEffect(() => {
    for (const move of contextMoves) if (move.status === "moving") told.current.delete(move.id);
    // One line at a time, and only to somebody looking: it is put away once said.
    if (!seen || !quiet) return;
    for (const move of contextMoves) {
      const line = told.current.has(move.id) ? null : contextMoveLine(move);
      if (line === null) continue;
      told.current.add(move.id);
      quietLine({ ...line, ...(move.status === "failed" ? { action: "Try again", undo: () => resumeContextMove(move.id) } : {}) });
      dismissContextMove(move.id);
      return;
    }
  }, [contextMoves, dismissContextMove, quiet, quietLine, resumeContextMove, seen]);

  // Every try is followed by a new row, or by `tried`.
  return useMemo(
    () => stopped.filter((move) => move.resumable !== true || (tries.current.get(move.id) ?? 0) >= RESUME_WAITS_MS.length),
    [stopped, tried],
  );
}
