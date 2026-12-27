import { useEffect, useSyncExternalStore } from "react";
import { useMeetingShown } from "../shownMeeting";
import { useMeetingsSnapshot } from "../useMeetings";

/**
 * How much of a phone's top bar the recording pill may take.
 *
 * `words`: the time and "Recording". `time`: the time alone, over a note,
 * whose bar has keys at both ends. `beside`: the time alone, against the Search
 * key, over the Work tab, whose switch has the left of its bar. The phone's shell knows which
 * page is up and the pill is mounted above it, so it is said here.
 */
export type PillRoom = "words" | "time" | "beside";

let room: PillRoom = "words";
const listeners = new Set<() => void>();

function set(next: PillRoom): void {
  if (next === room) return;
  room = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const current = () => room;

export function usePillRoom(): PillRoom {
  return useSyncExternalStore(subscribe, current, current);
}

export function useOffersPillRoom(next: PillRoom): void {
  useEffect(() => set(next), [next]);
  useEffect(() => () => set("words"), []);
}

/** Whether the pill is drawn over the page on screen, for what else would stand in its place. */
export function usePillUp(): boolean {
  const live = useMeetingsSnapshot().live;
  const shown = useMeetingShown();
  return live !== null && !shown;
}
