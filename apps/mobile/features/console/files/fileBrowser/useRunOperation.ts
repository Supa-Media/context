import { useCallback, useEffect, useRef } from "react";
import type { ToastSpec } from "../../../design/components/Toast";
import { toFileError } from "../browser";
import { requestMirrorRefresh } from "../../../offline/mirrorEvents";
import { raceTimeout } from "../../storage/timeout";
import { findEntry, foldersToRefresh } from "../tree";
import { NEEDS_CONNECTION, STALE_LISTING_MESSAGE, TIMED_OUT_MESSAGE } from "./copy";
import { parentPath } from "../paths";
import { OPERATION_TIMEOUT_MS } from "./timing";
import type { FileBrowserOptions } from "./types";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";
import type { ListingsValues } from "./useListings";
import type { OfflineQueueValues } from "./useOfflineQueue";

type OperationResult = {
  touched: string[];
  cascadeFrom?: string | readonly string[];
  /** What was done: a line that fades, with Undo beside it when there is one. */
  message?: string;
  /** The brush drawing in front of that line (`quietIcons.ts`). */
  icon?: ToastSpec["icon"];
  undo?: () => void;
  /** What only partly happened. Stays until dismissed, because the rest is the person's to do. */
  problem?: string;
  /** The change is already on screen, so a listing that did not reload leaves nothing out of date to warn about. */
  drawn?: boolean;
};
interface RunOptions {
  /**
   * The row being taken away or moved. When the bucket answers that it is not
   * there, that is what was asked for (another tab, an AI client or a second
   * press got to it first), so its folder is listed again and nothing is said,
   * unless the fresh listing still has it.
   */
  leaving?: string;
  /** Says the refusal itself, in place of the notice line. Not called when `leaving` was simply already gone. */
  failed?: () => void;
}
type RunOperationDeps =
  & { options: FileBrowserOptions }
  & Pick<FileActionsValues, "saidRef" | "workspaceId" | "workspaceGenerationRef">
  & Pick<BrowserStateValues, "nextToastId" | "operationRun" | "setBusy" | "setNotice" | "setToasts">
  & Pick<OfflineQueueValues, "listingsRef" | "offlineRef">
  & Pick<ListingsValues, "refresh">;

export const LISTING_REFRESH_TIMEOUT_MS = 10_000;

/**
 * Every mutation settles independently. Generations only arbitrate shared
 * chrome; they cannot turn a committed storage change into a failed rename.
 * A timeout releases the toolbar while its original promise remains watched.
 */
export function useRunOperation(deps: RunOperationDeps) {
  const {
    options, listingsRef, nextToastId, offlineRef, operationRun, refresh, saidRef, setBusy, setNotice,
    setToasts, workspaceId, workspaceGenerationRef,
  } = deps;
  // Context identity alone cannot invalidate work when the whole browser is
  // unmounted. A lifetime generation also prevents Strict Mode's discarded
  // mount from reconciling into its replacement.
  const lifetime = useRef({ mounted: true, generation: 0 });
  useEffect(() => {
    const state = lifetime.current;
    state.mounted = true;
    return () => {
      state.mounted = false;
      state.generation += 1;
    };
  }, []);
  const epoch = workspaceGenerationRef.current.epoch;
  const run = useCallback(async (
    work: () => Promise<OperationResult>,
    revert?: () => void,
    onCommitted?: () => void,
    how: RunOptions = {},
  ): Promise<boolean> => {
    // Undo/toast callbacks may outlive the workspace that created them. They
    // must not issue storage mutations or undo drawings in its replacement.
    if (!lifetime.current.mounted || workspaceGenerationRef.current.epoch !== epoch) return false;
    if (!options.canEdit || workspaceId === null) {
      revert?.();
      return false;
    }
    if (offlineRef.current.reachability === "offline") {
      setToasts([]);
      setNotice(NEEDS_CONNECTION);
      revert?.();
      return false;
    }
    const generation = lifetime.current.generation;
    const currentContext = () => lifetime.current.mounted &&
      lifetime.current.generation === generation && workspaceGenerationRef.current.epoch === epoch;
    const mine = ++operationRun.current;
    saidRef.current = null;
    const ownsChrome = () => currentContext() && operationRun.current === mine;
    setBusy(true);
    setNotice(null);
    setToasts([]);
    const working = (async () => await work())();
    let settled = await raceTimeout(working, {
      ms: OPERATION_TIMEOUT_MS,
      schedule: (fn, ms) => setTimeout(fn, ms),
      cancel: (handle) => clearTimeout(handle),
    });
    if (!currentContext()) return false;
    if (settled.kind === "timeout") {
      if (ownsChrome()) {
        setBusy(false);
        setNotice(TIMED_OUT_MESSAGE);
      }
      // Unknown is not failure. Keep the caller's autosave hold and pending
      // overlay until this very operation eventually commits or rejects.
      settled = await working.then(
        (value) => ({ kind: "value" as const, value }),
        (error: unknown) => ({ kind: "failed" as const, error }),
      );
    }
    if (!currentContext()) return false;
    if (settled.kind === "failed") {
      revert?.();
      const failure = toFileError(settled.error);
      if (ownsChrome()) setBusy(false);
      if (failure.code === "FILE_NOT_FOUND" && how.leaving !== undefined) {
        const folder = parentPath(how.leaving);
        const listed = await refresh([folder]).then((answer) => answer.pages, () => null);
        if (listed !== null && findEntry(listed, how.leaving) === null) return false;
      }
      if (how.failed !== undefined) {
        if (currentContext()) how.failed();
      } else if (ownsChrome()) setNotice(failure.message);
      return false;
    }
    const result = settled.value;
    const said = saidRef.current;
    saidRef.current = null;
    onCommitted?.();
    if (workspaceId !== null) requestMirrorRefresh(workspaceId, { own: true });
    if (ownsChrome()) setBusy(false);
    // Follow editor identity on commit. Confirmation is bounded background
    // work, and its failure can only qualify the listing, never the mutation.
    void (async () => {
      const reloaded = await raceTimeout(refresh(foldersToRefresh(result.touched, {
        cascadeFrom: result.cascadeFrom,
        loaded: Object.keys(listingsRef.current),
      })), {
        ms: LISTING_REFRESH_TIMEOUT_MS,
        schedule: (fn, ms) => setTimeout(fn, ms),
        cancel: (handle) => clearTimeout(handle),
      });
      if (!ownsChrome()) return;
      const stale = reloaded.kind !== "value" || reloaded.value.servedFromCache;
      setNotice(result.problem ?? said ?? (stale && result.drawn !== true ? STALE_LISTING_MESSAGE : null));
      if (result.message !== undefined && (!stale || result.drawn === true)) {
        nextToastId.current += 1;
        setToasts([{
          id: `op-${nextToastId.current}`, message: result.message,
          ...(result.icon === undefined ? {} : { icon: result.icon }),
          ...(result.undo === undefined ? {} : { undo: result.undo }),
        }]);
      }
    })();
    return true;
  }, [epoch, options.canEdit, refresh, workspaceId, workspaceGenerationRef, listingsRef, nextToastId,
    offlineRef, operationRun, saidRef, setBusy, setNotice, setToasts]);
  return { run };
}
export type RunOperationValues = ReturnType<typeof useRunOperation>;
