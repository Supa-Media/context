import { useEffect, useSyncExternalStore } from "react";

/**
 * Whether a surface on screen is already showing the running meeting.
 *
 * ## Why this exists
 *
 * `FloatingRecordingPill` is mounted once, above every route, and floats over
 * whatever you are reading — "a recording with no visible indicator is a bug and not a
 * mode". That was the only answer available while a meeting had nowhere of its
 * own to be.
 *
 * A computer's console is that place: the meeting's page stands where a note
 * would, and away from it the pill is in the title bar (`ConsoleLiveMeeting`).
 * A second pill floating over that would be a second copy, and the rule is
 * **one indicator per surface**. So the claim here is "this console is showing
 * it, wherever in this console it is", and it is the console that publishes it
 * rather than each of the two places.
 *
 * ## Why a module-level store rather than a context
 *
 * `FloatingRecordingPill` is mounted **above** the console in the tree, so it cannot
 * read a provider the console renders below it. That is `bottomChrome.ts`'s
 * argument verbatim, and this is that file's shape with a boolean in it.
 *
 * One claim rather than a set of registrations, because one console is on
 * screen at a time; `useCarriesMeeting` publishes `false` on the way out, so a
 * route that is not the console leaves the bar where it belongs.
 */

let carried = false;
const listeners = new Set<() => void>();

/**
 * How the surface carrying meetings brings one into view, while it is.
 *
 * A meeting started from somewhere other than that surface's own button —
 * resuming one from its note — has to land where the
 * meetings are shown: the console's panel when there is one, the meeting's own
 * page when there is not. The console registers the first through
 * `useCarriesMeeting`; nothing registered means the page.
 */
let shower: (() => void) | null = null;

export function setMeetingCarried(next: boolean): void {
  if (next === carried) return;
  carried = next;
  for (const listener of listeners) listener();
}

export function meetingCarried(): boolean {
  return carried;
}

export function subscribeMeetingCarried(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** For the bar, which stands down while something better is on screen. */
export function useMeetingCarried(): boolean {
  return useSyncExternalStore(subscribeMeetingCarried, meetingCarried, meetingCarried);
}

/**
 * Claim the running meeting for this surface, for as long as it is mounted.
 *
 * `carries` is a condition rather than a bare mount, because the console only
 * carries it at the densities that have a panel: `regionsFor` gives compact no
 * right panel at all, so a phone-width console shows the meeting nowhere and
 * the floating pill is still the whole indicator there.
 */
export function useCarriesMeeting(carries: boolean, show?: () => void): void {
  useEffect(() => {
    setMeetingCarried(carries);
    return () => setMeetingCarried(false);
  }, [carries]);
  useEffect(() => {
    if (!carries || show === undefined) return;
    shower = show;
    return () => {
      if (shower === show) shower = null;
    };
  }, [carries, show]);
}

/** Bring the running meeting into view on the carrying surface. `false` when nothing carries it. */
export function showCarriedMeeting(): boolean {
  if (!carried || shower === null) return false;
  shower();
  return true;
}
