import { useSyncExternalStore } from "react";

/**
 * Asking for the Shared with me list again after it failed.
 *
 * Convex keeps a failed answer for as long as anything subscribes to the query, and the page and the console's host
 * subscribe to the same one. So a retry has every reader let go for a moment, and then ask afresh.
 */

/** Long enough for every reader to have let go; short enough not to be seen. */
export const RETRY_GAP_MS = 60;

let paused = false;
const listeners = new Set<() => void>();

function set(next: boolean) {
  paused = next;
  for (const listener of [...listeners]) listener();
}

export function retryShared(): void {
  if (paused) return;
  set(true);
  setTimeout(() => set(false), RETRY_GAP_MS);
}

/** Whether a retry is letting go right now, which every reader skips its queries for. */
export function useSharedPaused(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => paused,
    () => paused,
  );
}
