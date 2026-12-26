import { useEffect, type RefObject } from "react";
import type { View } from "react-native";

/**
 * The arrow keys, Home, End and Space for a menu whose rows are drawn by
 * something other than `Menu` (the account card and Settings' Switch), so
 * every menu answers the same keys. `Menu` lights a row of its own; here the
 * focus itself moves from row to row, and Enter is the focused row's press.
 *
 * Web only: with no document there is no keyboard to answer.
 */
export function useMenuKeys(menu: RefObject<View | null>): void {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onKeyDown = (event: KeyboardEvent) => {
      const root = menu.current as unknown as HTMLElement | null;
      if (root === null || event.altKey || event.ctrlKey || event.metaKey) return;
      const rows = [...root.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')];
      const at = rows.findIndex((row) => row === document.activeElement);
      if (event.key === " ") {
        if (at === -1) return;
        event.preventDefault();
        if (!event.repeat) rows[at]!.click();
        return;
      }
      const next = { ArrowDown: at + 1, ArrowUp: at === -1 ? rows.length - 1 : at - 1, Home: 0, End: rows.length - 1 }[event.key];
      if (next === undefined || rows.length === 0) return;
      event.preventDefault();
      rows[(next + rows.length) % rows.length]!.focus();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [menu]);
}
