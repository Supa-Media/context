import { Platform } from "react-native";

/**
 * An icon-only button says what it does when the pointer rests on it, on the
 * web (Dev, 2026-12-25: "when i hover over icons like these. there is no
 * preview/explaination of what it does").
 *
 * One listener covers every button, so a new one cannot forget it: the name a
 * screen reader hears becomes the browser's own tooltip while the pointer is
 * there. `hoverName` gives shorter words where that name also carries a
 * subject ("Mark done: Fix the export").
 *
 * Not every icon needs it. Left alone: a button that shows words, an × that
 * closes or removes what it sits on (unless it warns of unsaved changes), an
 * arrow that opens a row in place, and anything larger than a button.
 */

const BUTTON = 'button, [role="button"], [role="link"], [role="tab"], [role="switch"], a[href]';
const PLAIN_X = /^(close|dismiss|cancel|clear|remove)\b/i;
/** The largest side of a thing people would call an icon. */
const ICON_BUTTON_MAX = 64;

/** Shorter words for the tooltip, spread on the button. React Native drops it. */
export function hoverName(words: string | undefined): object {
  return words === undefined ? {} : { dataSet: { hoverName: words } };
}

function nameToShow(button: HTMLElement): string | null {
  const name = button.dataset.hoverName ?? button.getAttribute("aria-label");
  if (name === null || name === "" || /\p{L}/u.test(button.textContent ?? "")) return null;
  const { width, height } = button.getBoundingClientRect();
  if (width > ICON_BUTTON_MAX || height > ICON_BUTTON_MAX) return null;
  // A switch in a settings row has its words beside it; one drawn as an icon does not.
  if (button.getAttribute("role") === "switch" && button.querySelector("svg") === null) return null;
  const icon = button.querySelector<HTMLElement>("[data-icon]")?.dataset.icon;
  if (icon === "close" && PLAIN_X.test(name) && !/unsaved/i.test(name)) return null;
  if (icon?.startsWith("chevron") === true && button.hasAttribute("aria-expanded") && !button.hasAttribute("aria-haspopup")) return null;
  return name;
}

let listening = false;

export function listenForHoverNames(): void {
  if (listening || Platform.OS !== "web" || typeof document === "undefined") return;
  listening = true;
  let named: HTMLElement | null = null;
  // Taken off again on the way out, so a name that changes is read fresh and nothing is left for a screen reader to repeat.
  const clear = () => {
    renamed?.disconnect();
    named?.removeAttribute("title");
    named = null;
  };
  const show = (button: HTMLElement) => {
    const name = nameToShow(button);
    if (name === null) return clear();
    if (button !== named) renamed?.observe(button, { attributes: true, attributeFilter: ["aria-label", "data-hover-name"] });
    named = button;
    if (button.getAttribute("title") !== name) button.setAttribute("title", name);
  };
  // A press can rename the button while the pointer stays put: Pause becomes Resume.
  const renamed = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => named !== null && show(named));
  document.addEventListener(
    "pointerover",
    (event) => {
      const button = event.target instanceof Element ? event.target.closest<HTMLElement>(BUTTON) : null;
      if (button !== named) clear();
      if (button === null || event.pointerType === "touch") return;
      // A title of its own (`useHoverTitle`) stays as it is.
      if (button !== named && button.hasAttribute("title")) return;
      show(button);
    },
    true,
  );
  document.documentElement.addEventListener("pointerleave", clear);
}
