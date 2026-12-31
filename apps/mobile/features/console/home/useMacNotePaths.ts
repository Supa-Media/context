import { useCallback, useEffect, useRef, useState } from "react";
import type { FileBrowser } from "../files/browser";

/** A burst of listings is one question to the Mac. */
const SETTLE_MS = 400;
/** As long as the way to a Mac waits for one answer (`relayedNotes.ts`): a slow Mac still lists its notes. */
const MAC_WAIT_MS = 20_000;

/**
 * Every note's path in a workspace on a Mac, for a phone, which keeps no copy to read them from. Asked again whenever
 * a listing changes (a note made, moved or deleted here or elsewhere) and when the Mac is heard from again.
 *
 * `paths` is `undefined` until the Mac has answered: a question that failed is not a workspace with nothing in it, and
 * `retry` is there to ask it again.
 */
export function useMacNotePaths(
  files: Pick<FileBrowser, "contextId" | "listings" | "macAsleep" | "macReach" | "readNotePaths">,
  asking: boolean,
): { paths?: readonly string[]; retry?: () => void; asking?: boolean } {
  const { contextId, listings, macReach, readNotePaths } = files;
  const asleep = files.macAsleep !== undefined;
  const [answer, setAnswer] = useState<{ of: string | null; paths: readonly string[] } | null>(null);
  // The workspace whose question failed. Kept while it is asked again, so the button that asked stays where it is.
  const [failed, setFailed] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const [asks, setAsks] = useState(0);
  const retry = useCallback(() => {
    setAgain(true);
    setAsks((n) => n + 1);
  }, []);
  const read = useRef(readNotePaths);
  read.current = readNotePaths;
  useEffect(() => {
    if (!asking || asleep || contextId === null) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void read.current?.(MAC_WAIT_MS).then(
        (paths) => {
          if (cancelled) return;
          setAgain(false);
          setFailed(paths === null ? contextId : null);
          if (paths !== null) setAnswer({ of: contextId, paths });
        },
        () => {
          if (cancelled) return;
          setAgain(false);
          setFailed(contextId);
        },
      );
    }, SETTLE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [asking, asleep, contextId, listings, macReach, asks]);
  if (asking && answer !== null && answer.of === contextId) return { paths: answer.paths };
  return asking && failed !== null && failed === contextId ? { retry, asking: again } : {};
}
