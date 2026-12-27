/**
 * Opening the iOS editor at one comment: the host's half, for a tapped alert or a link to a comment
 * (`../../comments/wantedThread.ts`). The guest's half is `../openThread.ts`.
 */

import { useEffect } from "react";
import type { View } from "react-native";
import { takeWantedThread, useThreadAsks } from "../../comments/wantedThread";
import type { HostExtras } from "./extras";

/** Where down the window an opened comment lands: high enough that its thread, drawn under its line, shows too. */
const LANDS_AT = 0.3;

/** How far the page scrolls to bring a comment `threadTop` below the editor's top edge to its place in the window. */
export function threadScroll(at: { editorTop: number; threadTop: number; windowHeight: number }): number {
  const delta = Math.round(at.editorTop + at.threadTop - at.windowHeight * LANDS_AT);
  return Math.abs(delta) < 8 ? 0 : delta;
}

/** Scroll the page to the comment, where the page is what scrolls. Elsewhere the editor has scrolled itself. */
export function scrollToThread(editor: View | null, threadTop: number, windowHeight: number, scrollBy: ((delta: number) => void) | undefined): void {
  if (scrollBy === undefined) return;
  editor?.measureInWindow((_x, editorTop) => {
    const delta = threadScroll({ editorTop, threadTop, windowHeight });
    if (delta !== 0) scrollBy(delta);
  });
}

export function useWantedThread(bridge: Pick<HostExtras, "setThread">, notePath: string | null | undefined): void {
  const asks = useThreadAsks();
  // An ask, and the scrolling after it, are for the note that was open. Always said: a copy of a note keeps its threads' ids.
  useEffect(() => () => bridge.setThread(null), [bridge, notePath]);
  useEffect(() => {
    // Handed over before the text holds it: the guest waits, and it alone knows if the reader has started reading.
    const thread = takeWantedThread(notePath, () => true);
    if (thread !== null) bridge.setThread(thread);
  }, [bridge, notePath, asks]);
}
