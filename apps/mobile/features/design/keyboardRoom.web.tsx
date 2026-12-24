/**
 * Room for the on-screen keyboard under a page that fills the window, the web half (`keyboardRoom.tsx` is the phone
 * app's). iOS Safari draws the keyboard over the page and shrinks only the *visual* viewport: the page keeps its height,
 * so a box at its foot is under the keys. This answers how much of the page they cover, for the page to give up.
 */

import { createContext, useEffect, useState, type RefObject } from "react";
import type { View } from "react-native";

/** Smaller than any keyboard: the browser's own bars coming and going. */
const LEAST = 80;

/** How much of a box ending at `bottom` the keyboard hides. None with no view to ask, or while the page is zoomed in. */
export function coveredBy(view: { height: number; offsetTop: number; scale: number } | null | undefined, bottom: number): number {
  if (view === null || view === undefined || view.scale > 1.01 || bottom - view.height < LEAST) return 0;
  return Math.max(0, Math.round(bottom - view.offsetTop - view.height));
}

export function useKeyboardRoom(page: RefObject<View | null>): number {
  const [covered, setCovered] = useState(0);
  useEffect(() => {
    const view = typeof window === "undefined" ? null : window.visualViewport;
    if (view === null || view === undefined) return;
    const follow = () => {
      const box = (page.current as unknown as HTMLElement | null)?.getBoundingClientRect();
      const next = box === undefined ? 0 : coveredBy(view, box.bottom);
      setCovered(next);
      // Safari has slid the whole page up to show the field; the page makes its own room, so it goes back.
      if (view.offsetTop > 0 && box !== undefined && box.bottom - view.height >= LEAST && view.scale <= 1.01) window.scrollTo(0, 0);
    };
    view.addEventListener("resize", follow);
    view.addEventListener("scroll", follow);
    follow();
    return () => {
      view.removeEventListener("resize", follow);
      view.removeEventListener("scroll", follow);
    };
  }, [page]);
  return covered;
}

/** Whether what is around already makes room for the keyboard, so nothing in it lifts itself as well (`KeyboardSticky`). */
export const KeyboardRoomMade = createContext(false);
