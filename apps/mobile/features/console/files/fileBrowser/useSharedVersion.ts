/**
 * A note just made, read back so it joins live sync.
 *
 * A create answers with the bucket's own version. Only a read answers with
 * the shared one (`c2.`), and the open editor joins live sync when it holds
 * that (`durable` in `BrowseScreen.tsx`). Used by a queued create once it
 * drains (`useOfflineQueue`) and by an ordinary first save (`useSaving`).
 */
import { useCallback, useEffect, useRef } from "react";
import type { BrowserStateValues } from "./useBrowserState";
import type { FileActionsValues } from "./useFileActions";

type SharedVersionDeps =
  & Pick<FileActionsValues, "readNote" | "workspaceId">
  & Pick<BrowserStateValues, "dispatch" | "editorRef" | "openRun">;

interface JustWritten {
  /** Where the bucket holds the note. */
  path: string;
  /** The text the write sent, when the caller has it: marks the read as the ancestor only if it holds exactly this. */
  text?: string;
  /** The name this device shows it under; the same, unless it was renamed here. */
  shownAt?: string;
  /** The version the write answered with. */
  etag: string;
  /**
   * An ordinary save's: whether the editor may move onto the shared version
   * now. While it may not, the answer is dropped and the note is read again
   * once it may. An answer that is not shared changes nothing, so a note in
   * older storage goes on as the save left it.
   *
   * Absent for a queued write, which follows whatever the read answers.
   */
  quiet?: () => boolean;
}

/** Waits between reads that failed, or that did not answer a shared version. */
const RETRY_MS = [500, 1500];
/** How soon to look again whether the editor is quiet. Local state, not a request. */
const QUIET_MS = 500;

export function useSharedVersion(deps: SharedVersionDeps) {
  const { dispatch, editorRef, openRun, readNote, workspaceId } = deps;
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);

  return useCallback(
    ({ path, shownAt = path, etag, text, quiet }: JustWritten): void => {
      if (workspaceId === null) return;
      const generation = openRun.current;
      // Still the open this write came from, on the version it made. A later
      // save or read owns the editor otherwise, and this must neither relabel
      // that newer text nor move its etag backwards.
      const current = () => {
        const open = editorRef.current;
        return (
          !gone.current && openRun.current === generation &&
          (open.path === path || open.path === shownAt) && open.etag === etag
        );
      };
      const whenQuiet = (attempt: number) => {
        setTimeout(() => {
          if (!current()) return;
          if (quiet?.() !== false) reread(attempt);
          else whenQuiet(attempt);
        }, QUIET_MS);
      };
      const retry = (attempt: number) => {
        const delay = RETRY_MS[attempt];
        if (delay === undefined) return;
        setTimeout(() => {
          if (current()) reread(attempt + 1);
        }, delay);
      };
      const reread = (attempt: number): void => {
        void readNote({ workspaceId, path })
          .then((canonical) => {
            if (!current()) return;
            const shared = canonical.etag.startsWith("c2.");
            if (!shared && quiet !== undefined) return retry(attempt);
            // Something was typed, sent or renamed while the read was out.
            if (quiet?.() === false) return whenQuiet(attempt);
            // A write's own sent text lets the read become the ancestor when it
            // holds exactly what was sent; otherwise keep the raw ACK so a
            // changed local draft is not replaced against the current shared version.
            const asSent = shared && text !== undefined && canonical.text === text;
            dispatch({
              type: "queueCanonicalized",
              etag: canonical.etag,
              text: canonical.text,
              ...(shared ? { baseEtag: asSent ? canonical.etag : etag } : {}),
            });
            if (!shared) retry(attempt);
          })
          .catch(() => retry(attempt));
      };
      reread(0);
    },
    [dispatch, editorRef, openRun, readNote, workspaceId],
  );
}
