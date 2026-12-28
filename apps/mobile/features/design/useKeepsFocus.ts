import { useEffect, useRef, type RefObject } from "react";
import type { View } from "react-native";

/**
 * Where buttons take each other's place, or a page closes with what it was about, the pressed one is gone. When `moved`
 * changes the keyboard goes to the first button standing in `within` now, or to `target`, and only when that left it
 * nowhere. A browser's only: elsewhere there is no focus to lose.
 */
export function useKeepsFocus(within: RefObject<View | null>, moved: string, target = "[role=button], button"): void {
  const last = useRef(moved);
  useEffect(() => {
    // Opening the page is not a change: the keyboard stays where it was.
    if (last.current === moved || typeof document === "undefined" || typeof document.querySelector !== "function") return;
    last.current = moved;
    // After a dialog or a panel that closed has given the focus back itself, where it still could.
    const timer = setTimeout(() => {
      if (document.activeElement !== null && document.activeElement !== document.body) return;
      (within.current as unknown as HTMLElement | null)?.querySelector<HTMLElement>(target)?.focus({ preventScroll: true });
    }, 80);
    return () => clearTimeout(timer);
  }, [within, moved, target]);
}
