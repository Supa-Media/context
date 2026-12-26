import { useEffect } from "react";
import { Platform } from "react-native";

/**
 * What is loading in the iPhone and Android apps, where there is no page to read it off (`screens.ts`): a loading state
 * says so itself while it is on screen. In a browser this does nothing, because the page is read there.
 *
 * It imports nothing of the app's, so `Loading` can use it anywhere.
 */
export interface BusyState {
  /** Its test id, or none. */
  id: string | null;
  /** What a screen reader says of it, or none. */
  said: string | null;
}

/** What the app's gates say while they wait for sign-in to be restored and draw nothing. */
export const STARTING = "app-starting";

const parts = new Set<BusyState>();
let changed: () => void = () => {};

export const busyParts = (): readonly BusyState[] => [...parts];
/** Hears each loading state come and go. One listener: the page timer. */
export function onBusyChange(listener: () => void): void {
  changed = listener;
}

export function useBusyPart(id: string | null, said: string | null = null): void {
  useEffect(() => {
    if (Platform.OS === "web") return;
    const part = { id, said };
    parts.add(part);
    changed();
    return () => {
      parts.delete(part);
      changed();
    };
  }, [id, said]);
}

/** `useBusyPart` for a loading state drawn in the middle of a screen. Draws nothing. */
export function BusyPart({ id }: { id: string }): null {
  useBusyPart(id);
  return null;
}
