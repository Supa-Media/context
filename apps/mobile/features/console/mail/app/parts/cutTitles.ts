import { useEffect } from "react";
import { Platform } from "react-native";

/** Keys that come as a row is hovered take room from its words, so they are measured again once those are there. */
const SETTLED_MS = 200;
const ours = new WeakSet<Element>();

/** The words under the pointer that end in "…" when there is no room, which may hold a few of another colour. */
function clipped(at: Element): Element | null {
  for (let each: Element | null = at, up = 0; each !== null && up < 3; each = each.parentElement, up += 1) if (getComputedStyle(each).textOverflow === "ellipsis") return each;
  return null;
}

function measure(at: Element) {
  const words = clipped(at);
  if (words === null) return;
  const cut = words.scrollWidth > words.clientWidth + 1 || words.scrollHeight > words.clientHeight + 1;
  if (cut) {
    ours.add(words);
    words.setAttribute("title", words.textContent ?? "");
  } else if (ours.delete(words)) words.removeAttribute("title");
}

/**
 * Words cut short say themselves in full where the pointer rests, on the web. One listener covers the whole of Agent
 * Mail, as `hoverNames.ts` does for icons, so a new row or head cannot forget it. A finger has no hover: there the
 * full words are a press away.
 */
export function useCutTitles(): void {
  useEffect(() => {
    if (Platform.OS !== "web") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = (event: PointerEvent) => {
      const at = event.target;
      if (event.pointerType === "touch" || !(at instanceof Element) || at.closest('[data-testid="agent-mail"]') === null) return;
      clearTimeout(timer);
      measure(at);
      timer = setTimeout(() => measure(document.elementFromPoint?.(event.clientX, event.clientY) ?? at), SETTLED_MS);
    };
    document.addEventListener("pointerover", over, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("pointerover", over, true);
    };
  }, []);
}
