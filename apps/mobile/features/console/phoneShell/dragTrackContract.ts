import type { ReactNode } from "react";

/** Which side of the phone shows: the files (`left`), the page, or the open note's tools (`right`). */
export type Side = "left" | "page" | "right";

/**
 * The page and its two drawers, moved together under the finger. `DragTrack.web.tsx` is the browser's half and
 * `DragTrack.tsx` the phone app's, whose drag runs on the gesture thread; both follow `drag.ts`.
 */
export interface DragTrackProps {
  side: Side;
  onSide: (side: Side) => void;
  /** The files, kept drawn while closed so opening them draws nothing new. */
  left: ReactNode;
  /** The open note's tools, kept drawn the same way. */
  right: ReactNode;
  /** Whether this page has files to swipe to; without them a swipe right does nothing. */
  canLeft: boolean;
  /** Whether this page has tools: only an open note does. */
  canRight: boolean;
  children: ReactNode;
}
