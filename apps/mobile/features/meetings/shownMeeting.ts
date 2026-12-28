import { useCallback, useSyncExternalStore } from "react";
import { useFocusEffect } from "expo-router";

/**
 * Whether the page on screen has the running meeting's own controls on it.
 *
 * The recording pill is on every page but one: the page where the meeting is
 * worked in, which draws the clock, Pause and End itself (the approved mock,
 * Dev, 2026-12-27). That page says so here, because the pill is mounted above
 * every route and cannot see into them.
 *
 * Claimed only while the page has the focus, not while it is mounted: a phone
 * keeps the page under the one pushed over it, and a claim that outlived its
 * turn on screen would leave a recording with nothing saying so. Counted, so
 * a page arriving before the last one has left never drops the claim.
 */
let showing = 0;
const listeners = new Set<() => void>();

function claim(): () => void {
  showing += 1;
  listeners.forEach((listener) => listener());
  return () => {
    showing -= 1;
    listeners.forEach((listener) => listener());
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const isShown = () => showing > 0;

export function useMeetingShown(): boolean {
  return useSyncExternalStore(subscribe, isShown, isShown);
}

/** Say that this page holds the running meeting's controls, while `shows`. */
export function useShowsMeeting(shows: boolean): void {
  useFocusEffect(useCallback(() => (shows ? claim() : undefined), [shows]));
}

/** The same, for a page that only sometimes holds them: drawn while it does, it draws nothing itself. */
export function ShowsMeeting(): null {
  useShowsMeeting(true);
  return null;
}
