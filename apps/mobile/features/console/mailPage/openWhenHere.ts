/**
 * Opening Agent Mail before its code is here keeps the page on screen until it is, for 0.3 seconds at most, instead of
 * an empty one (Urkel, Dec 25, 2026, for SUPA-430). With the code here, or `app.no-empty-frame` off, it opens at once.
 */

import { loadWorkspaceViews } from "../files/prefetchWorkspaceViews";
import { drawsArrivedViewsAtOnce, workspaceViewsNow } from "../files/workspaceViewsNow";

export const HOLD_PAGE_MS = 300;

let waiting: { cancel(): void } | null = null;

/** The last press wins: whatever is chosen next ends a wait, and the mail page then does not open over it. */
export function stopWaitingForMail(): boolean {
  if (waiting === null) return false;
  waiting.cancel();
  return true;
}

export function openWhenHere(open: () => void, load: (() => Promise<unknown>) | null = loadWorkspaceViews): void {
  stopWaitingForMail();
  if (load === null || !drawsArrivedViewsAtOnce() || workspaceViewsNow() !== null) return open();
  let over = false;
  const end = (then?: () => void) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    waiting = null;
    then?.();
  };
  const timer = setTimeout(() => end(open), HOLD_PAGE_MS);
  waiting = { cancel: () => end() };
  // A chunk that is lost opens the page too, which says so (`lazyChunk.ts`).
  load().then(
    () => end(open),
    () => end(open),
  );
}
