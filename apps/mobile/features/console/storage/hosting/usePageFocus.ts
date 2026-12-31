import { useCallback, useEffect, useRef } from "react";
import { Platform, type View } from "react-native";

/**
 * Where the keyboard is when one page here takes another's place (UI guide, section 11, "Focus comes back"): on the
 * new page's title, and back on the button that opened it once the last page closes. The page that went took the
 * focused button with it, so without this the next Tab starts from the top of the window.
 */
export function usePageFocus(page: string | null) {
  const ref = useRef<View>(null);
  const opener = useRef<string | null>(null);
  const shown = useRef(page);
  const opening = useCallback(() => {
    if (Platform.OS === "web") opener.current = (document.activeElement as HTMLElement | null)?.dataset.testid ?? null;
  }, []);
  useEffect(() => {
    if (shown.current === page) return;
    shown.current = page;
    const here = ref.current as unknown as HTMLElement | null;
    if (Platform.OS !== "web" || here === null) return;
    const at = document.activeElement;
    // Somebody already somewhere else is left there.
    if (at !== null && at !== document.body && !here.contains(at)) return;
    const back = page === null && opener.current !== null ? [...here.querySelectorAll<HTMLElement>("[data-testid]")].find((each) => each.dataset.testid === opener.current) ?? null : null;
    if (back !== null) return back.focus();
    const title = here.querySelector<HTMLElement>("h1, h2, [role=heading]");
    if (title === null) return;
    title.tabIndex = -1;
    title.style.outline = "none";
    title.focus();
  }, [page]);
  return { ref, opening };
}
