import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MeetingsState, MeetingView } from "../src/contract";

/** One answer of the app's, drawn again only when what it says changes. */
export function useMeetings<T>(state: MeetingsState, read: (state: MeetingsState) => T): T {
  const answer = () => read(state);
  return useSyncExternalStore(state.subscribe, answer, answer);
}

/** The time now to the last whole `everyMs`, told as each passes, so two clocks on a page never say two different seconds. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => whole(everyMs));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const next = () => (timer = setTimeout(() => (setNow(whole(everyMs)), next()), everyMs - (Date.now() % everyMs)));
    next();
    return () => clearTimeout(timer);
  }, [everyMs]);
  return now;
}
const whole = (everyMs: number) => Date.now() - (Date.now() % everyMs);

/** Whether a meeting is paused. One ended while paused stays so until it is over, and nothing on it flips back first. */
export function useHeld(meeting: MeetingView | null): boolean {
  const held = useRef(false);
  if (meeting?.phase !== "ending") held.current = meeting?.phase === "paused";
  return held.current;
}
