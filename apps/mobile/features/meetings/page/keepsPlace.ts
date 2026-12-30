import { useEffect, useRef, type RefObject } from "react";
import { Platform, type View } from "react-native";

/**
 * A keyboard's place on the page, kept while a meeting's page becomes its note.
 *
 * End takes its own button away, and the page that held it goes a moment
 * later, so without this the next Tab would start at the top of the window.
 */
const elementOf = (ref: RefObject<View | null>) => (Platform.OS === "web" ? (ref.current as unknown as HTMLElement | null) : null);

let handed: string | null = null;
const WHATEVER_IS_BEHIND = "";

/** This page is being closed, by a key that goes with it: the note behind it, if there is one, takes the place. */
export function handPlaceBack(): void {
  handed = WHATEVER_IS_BEHIND;
  // Nothing behind it: a note opened later is not where this was.
  setTimeout(() => {
    if (handed === WHATEVER_IS_BEHIND) handed = null;
  }, 1000);
}

/** The meeting's page is about to be replaced by the note at `path`. */
export function handPlaceTo(path: string, from: RefObject<View | null>): void {
  handed = elementOf(from)?.contains(document.activeElement) === true ? path : null;
}

/** The note that took its place takes the focus with it, unless something else already has. */
export function useTakesPlace(path: string | null, page: RefObject<View | null>): void {
  useEffect(() => {
    if (path === null || handed === null || (handed !== path && handed !== WHATEVER_IS_BEHIND)) return;
    handed = null;
    if (document.activeElement === document.body) elementOf(page)?.focus({ preventScroll: true });
  }, [path, page]);
}

/** The element a `ScrollView` scrolls, for `useHoldsPlace`. */
export const scrollerOf = (ref: RefObject<unknown>) => (ref.current as { getScrollableNode?: () => HTMLElement } | null)?.getScrollableNode?.();

/**
 * A page that arrives, or changes under the key that was pressed, has the
 * place when nothing else does: the pill and the panel's title go as the
 * meeting opens, End and Try again as it answers. `now` is what changes.
 */
export function useHoldsPlace(node: () => HTMLElement | null | undefined, now: string): void {
  const get = useRef(node);
  get.current = node;
  useEffect(() => {
    if (Platform.OS !== "web") return undefined;
    const take = () => {
      if (document.activeElement === document.body) get.current()?.focus({ preventScroll: true });
    };
    take();
    // What opened this page may go only once the page has said it is there.
    const later = setTimeout(take, 50);
    return () => clearTimeout(later);
  }, [now]);
}

/** The first control in `place` that can be pressed. */
export const firstKey = (place: RefObject<View | null>) => elementOf(place)?.querySelector<HTMLElement>('button:not([disabled]), [role="button"]:not([aria-disabled="true"])') ?? null;

/**
 * Keys that give way to other keys in the same place: Pause to Resume.
 * When the one the keyboard was on goes, the first there now has it, or `or`
 * where none is left.
 * `now` is whatever changes when they do.
 */
export function useKeysKeepPlace(place: RefObject<View | null>, now: unknown, or?: RefObject<View | null>): void {
  const last = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const element = elementOf(place);
    if (element === null) return undefined;
    const into = (event: FocusEvent) => (last.current = event.target as HTMLElement);
    // Leaving by the person's own move is not being dropped: the key they left is still there to go back to.
    const out = (event: FocusEvent) => {
      if (event.relatedTarget !== null) last.current = null;
    };
    element.addEventListener("focusin", into);
    element.addEventListener("focusout", out);
    return () => {
      element.removeEventListener("focusin", into);
      element.removeEventListener("focusout", out);
    };
  }, [place]);
  useEffect(() => {
    const had = last.current;
    if (had === null || had.isConnected || document.activeElement !== document.body) return;
    last.current = null;
    (firstKey(place) ?? (or === undefined ? null : elementOf(or)))?.focus({ preventScroll: true });
  }, [place, now, or]);
}

/** Spread on the page: focused by the page itself, never by Tab. */
export const TAKES_FOCUS: object = Platform.OS === "web" ? { tabIndex: -1 } : {};
/** With `TAKES_FOCUS`: a whole page is not a control, and draws no ring. */
export const NO_RING = { outlineWidth: 0, outlineStyle: "none" as never } as const;
