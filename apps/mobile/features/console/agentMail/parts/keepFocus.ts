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
  const was = document.activeElement;
  let left = TRIES;
  const look = () => {
    const held = document.activeElement;
    const again = () => void ((left -= 1) > 0 && setTimeout(look, EVERY_MS));
    // Still on what is about to go, or, where it never goes, on what never needed this.
    if (held !== null && held !== document.body) return held === was ? again() : undefined;
    const all = [...document.querySelectorAll<HTMLElement>("[data-testid]")];
    const to = ids.flatMap((id) => all.find((each) => each.dataset.testid === id) ?? [])[0];
    to?.focus();
    if (to === undefined || document.activeElement !== to) again();
  };
  setTimeout(look, 0);
}

/** The word picked in this `ViewSwitch`, by its `testID`; none where it is not drawn. */
export const pickedIn = (testID: string): string[] =>
  Platform.OS !== "web" ? [] : [...document.querySelectorAll<HTMLElement>(`[data-testid^="${testID}-"]`)].filter((each) => (each.getAttribute("aria-selected") ?? each.getAttribute("aria-checked")) === "true").flatMap((each) => each.dataset.testid ?? []);
