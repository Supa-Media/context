import { useEffect, useState, useSyncExternalStore } from "react";
import type { MeetingsState } from "../src/contract";

/** One answer of the app's, drawn again only when what it says changes. */
export function useMeetings<T>(state: MeetingsState, read: (state: MeetingsState) => T): T {
  const answer = () => read(state);
  return useSyncExternalStore(state.subscribe, answer, answer);
}

/** The time now, told again every `everyMs`. */
export function useNow(everyMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}
