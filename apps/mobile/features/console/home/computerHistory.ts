import { useEffect } from "react";
import type { HistoryState, Place } from "../files/history";
import type { SlideDirection } from "../../design/components/PageSlide";
import { slideDirection } from "./phoneBack";

/**
 * WHICH WAY A COMPUTER'S PAGE ARRIVES.
 *
 * A phone reads "back" off the pages it has shown (`phoneHistory.ts`), and a
 * computer records none there. Without it the note bar's Back brought the last
 * note in from the right, as if it were a new one. A computer has the list its
 * `‹ ›` walk (`files/history.ts`), so the pages on either side of the cursor
 * answer it: whatever opens the page behind it, the bar, the keyboard or the
 * browser's own Back, is going back.
 *
 * A module value, like `phoneHistory.ts` and for its reason: what keeps the
 * list (`useConsoleHistory`) and what draws the page (`DocumentSurface`) are
 * far apart. It is written after the page has changed, so while a change is
 * being drawn it still says what was on either side of the page being left.
 */
let behind: string | null = null;
let ahead: string | null = null;

const pathOf = (place: Place | undefined): string | null => (place?.kind === "path" ? place.path : null);

export function setPagesBeside(history: HistoryState): void {
  behind = pathOf(history.entries[history.at - 1]);
  ahead = pathOf(history.entries[history.at + 1]);
}

export function usePagesBeside(history: HistoryState): void {
  useEffect(() => setPagesBeside(history), [history]);
  useEffect(() => () => setPagesBeside({ entries: [], at: -1 }), []);
}

/** `slideDirection`, once the pages on either side of this one have had their say. */
export function computerSlideDirection(from: string, to: string): SlideDirection {
  if (from !== to && to === behind) return "back";
  if (from !== to && to === ahead) return "forward";
  return slideDirection(from, to);
}
