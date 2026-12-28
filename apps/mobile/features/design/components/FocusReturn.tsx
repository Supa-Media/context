import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { densityFor } from "../../app/frame";

/**
 * Where the keyboard was goes back to where it was, once a dialog or search
 * has closed. The browser only: iOS and Android do this themselves.
 *
 * react-native-web's `Modal` means to do it and cannot for a box with a field
 * in it: it notes what has the focus after the field has already taken it, so
 * on closing it remembers a field that is gone, and the focus falls to the
 * page's body. Tab then starts again from the top of the app.
 *
 * Drawn as the **first child inside the `Modal`**, which is what makes it
 * early enough: layout effects run in order, so this one reads the focus
 * before a later sibling's `autoFocus` moves it, and after a menu the box was
 * opened from has handed the focus back to its own row.
 *
 * It gives the focus back only when nothing has it. Whatever a choice has
 * already moved the focus to keeps it.
 */
export function FocusReturn({
  wentSomewhere,
}: {
  /**
   * Set when the box closed by opening another page: a note's text is then not
   * given the focus back, so no key lands in the note being left.
   */
  wentSomewhere?: RefObject<boolean>;
}) {
  const cameFrom = useRef<Place | null>(null);
  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    // A box that takes over from another in one step finds nothing focused, and goes back to where the first would have.
    const place = placeNow() ?? handedOver;
    handedOver = null;
    cameFrom.current = place;
    return () => {
      handedOver = place;
    };
  }, []);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const place = cameFrom.current;
    return () => {
      if (handedOver === place) handedOver = null;
      if (place !== null) goBack(place, wentSomewhere);
      renamedRow = null;
    };
  }, [wentSomewhere]);
  return null;
}

interface Place {
  control: HTMLElement;
  /** The boxes round the control, nearest first, to find a renamed row in the list it was in. */
  around: HTMLElement[];
  /** Where the caret was in a note. A field keeps its own. */
  caret: { from: Node; fromAt: number; to: Node; toAt: number } | null;
}

/** The place of a box that is closing, for one opening in the same step. */
let handedOver: Place | null = null;
let renamedRow: { from: string; to: string } | null = null;

/**
 * A row of a file list was renamed, and is about to be drawn again under its
 * new path. If that row is where the keyboard was, the new one gets it.
 */
export function focusFollowsRow(from: string, to: string): void {
  renamedRow = { from, to };
}

function lost(): boolean {
  const at = document.activeElement;
  return at === null || at === document.body;
}

function placeNow(): Place | null {
  const control = document.activeElement;
  if (lost() || !(control instanceof HTMLElement) || control.matches("iframe")) return null;
  const around: HTMLElement[] = [];
  for (let box = control.parentElement; box !== null; box = box.parentElement) around.push(box);
  const picked = control.isContentEditable ? document.getSelection() : null;
  const caret =
    picked?.anchorNode && picked.focusNode
      ? { from: picked.anchorNode, fromAt: picked.anchorOffset, to: picked.focusNode, toAt: picked.focusOffset }
      : null;
  return { control, around, caret };
}

function goBack({ control, around, caret }: Place, wentSomewhere: RefObject<boolean> | undefined): void {
  if (!lost()) return;
  if (!control.isConnected) return renamed(control, around)?.focus({ preventScroll: true });
  if (control.isContentEditable || control.matches("input, textarea")) {
    // On a phone, focusing text again would bring the keyboard back up over the page.
    if (wentSomewhere?.current === true || densityFor(window.innerWidth) === "compact") return;
  }
  control.focus({ preventScroll: true });
  if (caret !== null && control.contains(caret.from) && control.contains(caret.to)) {
    document.getSelection()?.setBaseAndExtent(caret.from, caret.fromAt, caret.to, caret.toAt);
  }
}

/** The control of the row that has taken the place of a renamed one, in the same list. */
function renamed(control: HTMLElement, around: readonly HTMLElement[]): HTMLElement | null {
  if (renamedRow === null) return null;
  const { from, to } = renamedRow;
  if (control.closest<HTMLElement>("[data-row-path]")?.dataset.rowPath !== from) return null;
  const list = around.find((box) => box.isConnected);
  const rows = [...(list?.querySelectorAll<HTMLElement>("[data-row-path]") ?? [])];
  return rows.find((row) => row.dataset.rowPath === to)?.querySelector<HTMLElement>('[tabindex="0"], button') ?? null;
}
