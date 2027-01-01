import { Platform } from "react-native";

/**
 * An icon-only button says what it does when the pointer rests on it, on the
 * web (Dev, 2026-12-25: "when i hover over icons like these. there is no
 * preview/explaination of what it does").
 *
 * One listener covers every button, so a new one cannot forget it: the name a
 * screen reader hears is drawn beside it (`components/HoverLabel.web.tsx`)
 * while the pointer is there. The browser's own tooltip did this first, and
 * took so long to come that people asked what the button was (Dev, the same
 * day). `hoverName` gives shorter words where that name also carries a subject
 * ("Mark done: Fix the export").
 *
 * An icon that is no button but means something, such as where a workspace
 * lives in its menu row, says so too: `hoverName` on its own box.
 *
 * Not every icon needs it. Left alone: a button that shows words, an × that
 * closes or removes what it sits on (unless it warns of unsaved changes), an
 * arrow that opens a row in place, and anything larger than a button.
 */

const BUTTON = 'button, [role="button"], [role="link"], [role="tab"], [role="switch"], a[href], [data-hover-name]';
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

/** How long the pointer rests before the label comes, so passing over a row of icons shows nothing. */
export const HOVER_LABEL_MS = 300;
/** Once one has shown, the next icon's comes at once for this long. */
const WARM_MS = 400;
/** How often a label that shows is checked against its button, which can be renamed, moved or gone under a still pointer. */
const CHECK_MS = 100;

export interface HoverLabelNow {
  words: string;
  /** Where the button is in the window. */
  rect: DOMRect;
}

let now: HoverLabelNow | null = null;
const listeners = new Set<() => void>();
export const hoverLabelNow = (): HoverLabelNow | null => now;
export function onHoverLabel(changed: () => void): () => void {
  listeners.add(changed);
  return () => void listeners.delete(changed);
}
function say(next: HoverLabelNow | null) {
  if (now === next) return;
  now = next;
  for (const each of listeners) each();
}

let listening = false;

export function listenForHoverNames(): void {
  if (listening || Platform.OS !== "web" || typeof document === "undefined") return;
  listening = true;
  let resting: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let checking: ReturnType<typeof setInterval> | undefined;
  let warmUntil = 0;
  const hide = () => {
    clearTimeout(timer);
    clearInterval(checking);
    if (now !== null) warmUntil = Date.now() + WARM_MS;
    say(null);
  };
  const show = (button: HTMLElement) => {
    const check = () => {
      // The row it sat in may have gone.
      const words = button.isConnected ? nameToShow(button) : null;
      if (words === null) return hide();
      const rect = button.getBoundingClientRect();
      if (now?.words !== words || now.rect.top !== rect.top || now.rect.left !== rect.left) say({ words, rect });
    };
    check();
    if (now !== null) checking = setInterval(check, CHECK_MS);
  };
  document.addEventListener(
    "pointerover",
    (event) => {
      const button = event.target instanceof Element ? event.target.closest<HTMLElement>(BUTTON) : null;
      if (button === resting) return;
      hide();
      resting = button;
      // A title of its own (`useHoverTitle`) is the browser's to show.
      if (button === null || event.pointerType === "touch" || button.hasAttribute("title") || nameToShow(button) === null) return;
      if (Date.now() < warmUntil) show(button);
      else timer = setTimeout(() => show(button), HOVER_LABEL_MS);
    },
    true,
  );
  document.documentElement.addEventListener("pointerleave", () => {
    hide();
    resting = null;
  });
  // A press, a key or a scroll is past asking; the label comes back when the pointer does.
  for (const past of ["pointerdown", "keydown", "scroll"]) document.addEventListener(past, hide, { capture: true, passive: true });
}
