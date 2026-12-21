import { useEffect, useRef } from "react";
import { whenIdle } from "../../app/whenIdle";
import { PREFETCH_SHOWN_LIMIT } from "../files/fileBrowser/notePrefetch";

/** How long a busy page may hold the read-ahead back before it runs anyway. */
const SHOWN_IDLE_MS = 2_000;

/**
 * Read ahead the first notes a phone list shows, once the page is idle, so a tap
 * opens without waiting for its read (Dev, 2026-12-21). Asked again only when
 * the notes on screen change; `read` (the browser's `prefetchShown`) batches
 * them and skips any already on their way.
 */
export function useReadShownAhead(paths: readonly string[], read: ((paths: readonly string[]) => void) | undefined): void {
  const first = paths.slice(0, PREFETCH_SHOWN_LIMIT).join("\n");
  const reader = useRef(read);
  reader.current = read;
  useEffect(() => {
    if (first === "") return undefined;
    return whenIdle(() => reader.current?.(first.split("\n")), SHOWN_IDLE_MS);
  }, [first]);
}
