import { Platform } from "react-native";

/** A thread just opened draws its box once it has been read, so it is looked for a few times. */
const TRIES = 20;
const EVERY_MS = 50;

/**
 * What the keyboard was on is going away, so it goes to the first of these (`testID`s) that is there once it has. The
 * browser only, and only where nothing else has taken the focus. No ring is drawn after a pointer (`FocusRing`).
 */
export function keepFocus(...ids: readonly string[]): void {
  if (Platform.OS !== "web") return;
  let left = TRIES;
  const look = () => {
    const held = document.activeElement;
    if (held !== null && held !== document.body) return;
    const all = [...document.querySelectorAll<HTMLElement>("[data-testid]")];
    const to = ids.flatMap((id) => all.find((each) => each.dataset.testid === id) ?? [])[0];
    to?.focus();
    if (document.activeElement !== to || to === undefined) if ((left -= 1) > 0) setTimeout(look, EVERY_MS);
  };
  setTimeout(look, 0);
}
