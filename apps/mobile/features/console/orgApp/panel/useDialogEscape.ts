import { useEffect, useRef } from "react";
import { Platform } from "react-native";

/**
 * Escape shuts the topmost thing only. A dialog hears the key as it comes up, and the page behind it and a menu over it
 * as it goes down: so while a dialog is open the page's own Escape is held, and a menu's is not also the dialog's.
 * `menuOpen` says whether a menu is over the dialog now. Answers the dialog's `onClose`.
 */
export function useDialogEscape(menuOpen: () => boolean, close: () => void): () => void {
  const latest = useRef(menuOpen);
  latest.current = menuOpen;
  const menuTook = useRef(false);
  useEffect(() => {
    if (Platform.OS !== "web" || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      menuTook.current = latest.current();
      event.preventDefault();
    };
    // Ahead of the menu's own listener, which has shut it by the time the key reaches the page.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return () => {
    if (menuTook.current) menuTook.current = false;
    else close();
  };
}
