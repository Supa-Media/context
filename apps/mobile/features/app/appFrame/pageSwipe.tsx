import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated } from "react-native";

/**
 * A phone's page while a finger is pulling it off to the right (UI guide, section 6, Swipes).
 *
 * The page and the bar over it are two trees: the bar is the frame's and the page is the pane's. They have to move as
 * one sheet of paper, so the frame owns how far the sheet has been pulled and both read it here.
 */
export interface PageSwipe {
  /** How far right the page has been pulled, in points. */
  across: Animated.Value;
  /** A page is being pulled, or is settling. Nothing is moved, or drawn under it, otherwise. */
  active: boolean;
  setActive: (active: boolean) => void;
  /** Home's own bars, for the Home drawn under the page. */
  homeBars?: ReactNode;
}

const PageSwipeContext = createContext<PageSwipe | null>(null);
export const PageSwipeProvider = PageSwipeContext.Provider;

/** The frame's: one page is pulled at a time, so there is one of these. */
export function useOwnPageSwipe(): PageSwipe {
  const [active, setActive] = useState(false);
  const across = useRef(new Animated.Value(0)).current;
  return useMemo(() => ({ across, active, setActive }), [across, active]);
}

/** The frame's swipe, or one of the page's own where there is no frame around it. */
export function usePageSwipe(): PageSwipe {
  const own = useOwnPageSwipe();
  return useContext(PageSwipeContext) ?? own;
}
