/** Opening a picture in a thread keeps the reader's place: what was pressed stays put, and all of it comes into view. */

import { createContext } from "react";

export interface LogPlace {
  /** The thread's box is about to change height under a press, so its log does not go to its end for it. */
  hold: () => void;
  /** The box that scrolls, in a browser; null on a phone. */
  box: () => HTMLElement | null;
}

/** Null where a message is drawn outside a thread's log. */
export const LogPlaceContext = createContext<LogPlace | null>(null);

/** Under the fade at the log's top, and as much at its foot. */
const EDGE = 16;

/** How far to scroll so a picture whose top was at `was` is there again, or higher where its foot would be cut off. */
export function scrollFor(was: number, now: { top: number; bottom: number }, view: { top: number; bottom: number }): number {
  const stay = now.top - was;
  const over = now.bottom - stay - (view.bottom - EDGE);
  const room = was - (view.top + EDGE);
  // A top already out of sight comes back into it.
  return room < 0 ? stay + room : stay + Math.max(0, Math.min(over, room));
}
