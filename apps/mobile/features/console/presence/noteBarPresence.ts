/**
 * The open note's room, for the phone's bar over the note. The bar is drawn by the console's frame and the room is
 * joined by the pane inside it, so the room travels through this small store rather than up through the frame, the way
 * `texWriting.ts` carries Tex's run to the pile.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useFlagWhereConnected } from "../../flags/useFlag";
import type { Presence } from "./presenceContract";

let shown: Presence | null = null;
const listeners = new Set<() => void>();

/** Every field the same: the pane builds the object again on each render, with nothing new in it. */
function same(a: Presence, b: Presence): boolean {
  const keys = Object.keys(a) as (keyof Presence)[];
  return keys.length === Object.keys(b).length && keys.every((key) => key in b && Object.is(a[key], b[key]));
}

function set(next: Presence | null, quiet = false): void {
  if (shown === next) return;
  if (quiet && shown !== null && next !== null && same(shown, next)) return;
  shown = next;
  for (const listener of [...listeners]) listener();
}

/** Say whose room the bar shows; `null` while no note is held, and when the pane goes away. */
export function useShowInNoteBar(presence: Presence | null): void {
  // Off, every new object redraws the bar and the phone's tools, as it did.
  const quiet = useFlagWhereConnected("app.quiet-note-bar");
  useEffect(() => {
    set(presence, quiet);
  }, [presence, quiet]);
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

const never = () => null;

/**
 * The same room for the console's frame, which only needs it at the moment it writes into a note: subscribing there
 * redraws the whole screen each time somebody arrives or the room connects. Off, it subscribes, as it did.
 */
export function useNoteBarPresenceWhenAsked(): () => Presence | null {
  const quiet = useFlagWhereConnected("app.quiet-note-bar");
  const seen = useSyncExternalStore(subscribe, quiet ? never : now, quiet ? never : now);
  const then = useCallback(() => seen, [seen]);
  return quiet ? now : then;
}
