/** Goes up every `everyMs` while the page is looked at, and on coming back to one left for longer than that. */
import { useEffect, useState } from "react";
import { AppState } from "react-native";

/** Most of a workspace's sheets are synced once an hour; what people log themselves can change at any time. */
export const READ_AGAIN_MS = 5 * 60_000;

export function useReadAgain(on: boolean, everyMs: number = READ_AGAIN_MS): number {
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!on) return;
    let last = Date.now();
    const again = () => {
      if (AppState.currentState === "background" || AppState.currentState === "inactive" || Date.now() - last < everyMs) return;
      last = Date.now();
      setRound((n) => n + 1);
    };
    const timer = setInterval(again, everyMs);
    const back = AppState.addEventListener("change", again);
    return () => {
      clearInterval(timer);
      back.remove();
    };
  }, [on, everyMs]);
  return round;
}
