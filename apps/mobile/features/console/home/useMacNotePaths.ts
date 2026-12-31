import { useEffect, useRef, useState } from "react";
import type { FileBrowser } from "../files/browser";

/** A burst of listings is one question to the Mac. */
const SETTLE_MS = 400;

/**
 * Every note's path in a workspace on a Mac, for a phone, which keeps no copy to read them from. Asked again whenever
 * a listing changes (a note made, moved or deleted here or elsewhere) and when the Mac is heard from again.
 *
 * `undefined` until the Mac has answered: a question that failed is not a workspace with nothing in it.
 */
export function useMacNotePaths(
  files: Pick<FileBrowser, "contextId" | "listings" | "macAsleep" | "macReach" | "readNotePaths">,
  asking: boolean,
): readonly string[] | undefined {
  const { contextId, listings, macReach, readNotePaths } = files;
  const asleep = files.macAsleep !== undefined;
  const [answer, setAnswer] = useState<{ of: string | null; paths: readonly string[] } | null>(null);
  const read = useRef(readNotePaths);
  read.current = readNotePaths;
  useEffect(() => {
    if (!asking || asleep || contextId === null) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void read.current?.().then(
        (paths) => {
          if (!cancelled && paths !== null) setAnswer({ of: contextId, paths });
        },
        () => undefined,
      );
    }, SETTLE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [asking, asleep, contextId, listings, macReach]);
  return asking && answer !== null && answer.of === contextId ? answer.paths : undefined;
}
