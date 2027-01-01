import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { isComposing } from "../../../../engine/composing";

/** Escape anywhere on the page. `close` answers whether there was something to close; an editor or a menu that took the key first keeps it. */
export function useEscape(close: () => boolean): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isComposing(event)) return;
      if (latest.current()) event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
}
