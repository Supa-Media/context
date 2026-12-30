import { useCallback, useEffect, useRef } from "react";

/**
 * Closing a side panel puts the keyboard back on whatever opened it (UI guide section 11). Call the returned
 * `remember` in the press that opens the panel from the page, never for a pick made inside the panel, whose row goes
 * with it. Web only: a phone app's focus is the system's.
 */
export function usePanelOpener(open: boolean): () => void {
  const opener = useRef<{ node: HTMLElement; testID: string | null; label: string | null } | null>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    const closed = wasOpen.current && !open;
    wasOpen.current = open;
    if (!closed || typeof document === "undefined") return;
    const from = opener.current;
    // A page read again since then has a new node for the same thing.
    const again = (name: string, value: string | null | undefined) => (value == null ? null : document.querySelector<HTMLElement>(`[${name}="${CSS.escape(value)}"]`));
    const back = from?.node.isConnected ? from.node : (again("data-testid", from?.testID) ?? again("aria-label", from?.label));
    if (back !== null) return back.focus();
    // A figure on the office floor is drawn on a canvas and can't hold the keyboard: the floor does, else the page.
    const place = document.querySelector<HTMLElement>('[data-testid="office-floor"]') ?? document.querySelector<HTMLElement>('[data-testid="org-page"]');
    if (place === null) return;
    place.tabIndex = -1;
    place.style.outline = "none";
    place.focus();
  }, [open]);
  return useCallback(() => {
    if (typeof document === "undefined") return;
    const node = document.activeElement as HTMLElement | null;
    opener.current = node === null || node === document.body ? null : { node, testID: node.getAttribute("data-testid"), label: node.getAttribute("aria-label") };
  }, []);
}
