/**
 * The open note's room, for the phone's bar over the note. The bar is drawn by the console's frame and the room is
 * joined by the pane inside it, so the room travels through this small store rather than up through the frame, the way
 * `texWriting.ts` carries Tex's run to the pile.
 */
import { useEffect, useSyncExternalStore } from "react";
import type { Presence } from "./presenceContract";

let shown: Presence | null = null;
const listeners = new Set<() => void>();

function set(next: Presence | null): void {
  if (shown === next) return;
  shown = next;
  for (const listener of [...listeners]) listener();
}

/** Say whose room the bar shows; `null` while no note is held, and when the pane goes away. */
export function useShowInNoteBar(presence: Presence | null): void {
  useEffect(() => {
    set(presence);
  }, [presence]);
  useEffect(() => () => set(null), []);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const now = () => shown;

export function useNoteBarPresence(): Presence | null {
  return useSyncExternalStore(subscribe, now, now);
}
