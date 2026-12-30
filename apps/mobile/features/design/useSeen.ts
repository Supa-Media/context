import { useEffect, useState } from "react";
import { AppState } from "react-native";

const seenNow = (): boolean =>
  typeof document === "undefined" ? AppState.currentState !== "background" : document.visibilityState !== "hidden";

/** Whether the app is on screen, so a line that leaves by itself doesn't do it behind another window or tab. */
export function useSeen(): boolean {
  const [seen, setSeen] = useState(seenNow);
  useEffect(() => {
    const changed = () => setSeen(seenNow());
    changed();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", changed);
      return () => document.removeEventListener("visibilitychange", changed);
    }
    const subscription = AppState.addEventListener("change", changed);
    return () => subscription.remove();
  }, []);
  return seen;
}
