import { createPageWaits, PageArrival } from "@context/sdk/pageNeeds";
import { createContext, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Platform, StyleSheet, View, useWindowDimensions, type ViewStyle } from "react-native";
import { layout } from "../tokens/layout";
import { motion } from "../tokens/motion";
import { useSharedReducedMotion } from "./Reveal";

/** Which way a page change moves: deeper pushes in from the right, up comes in from the left. */
export type SlideDirection = "forward" | "back" | "none";

/**
 * How a page arrives (UI guide, section 6). On a phone it crosses the screen: a third of the width, at the slowest of
 * the three speeds. On a computer the pane is wide and the page is already where the eye is, so it fades in with a
 * small nudge, at the middle speed: a third of a wide window is a long way to throw a page of text.
 */
export const PAGE_NUDGE = 24;
export function pageArrival(width: number): { travel: number; ms: number } {
  return width < layout.narrowBreakpoint ? { travel: width / 3, ms: motion.crossMs } : { travel: PAGE_NUDGE, ms: motion.layoutMs };
}

/** Brings the page that slides in from `from` to one side, for what is on it: a page pushed over it does (`usePushedOver`). */
export type Arrive = (from: number, ms: number) => (() => void) | undefined;
export const SlidingPage = createContext<Arrive | null>(null);

/** How long an arrival waits for a page that has nothing to draw yet. After that the page is simply there. */
const WAIT_MS = 1_000;

/**
 * A page that slides in when it changes, the way Apple Notes moves between a
 * folder and a note (owner, 2026-10-01: *"we could benefit from adding
 * animations when navigating different pages similar to apple notes"*).
 *
 * The page on screen used to be replaced in one frame, so going into a folder,
 * opening a note and going back all looked the same — a flash — and nothing
 * said which way you had gone. Now a page you go *into* comes in from the
 * right and one you go back *up* to comes in from the left, fading up as it
 * travels, on the app's own curve (`pageArrival`: how far and how long).
 *
 * Only the arriving page moves: the console draws one page at a time and the
 * one it is leaving is already gone, so this is a push's second half rather
 * than a stack with two pages in it — which is also what keeps a long note
 * from being drawn twice while it travels.
 *
 * Reduced motion draws the page where it belongs, at once. The first page is
 * never animated (unless it came `after` another): arriving in the app is not a navigation.
 *
 * **It waits for the page.** One drawn by `<Page>` may have nothing to show
 * yet, and a slide that ran meanwhile moved an empty screen and left the page
 * to pop in after it. So it starts on the frame the page is first drawn.
 *
 * In a browser the browser moves the page itself (`arriveFrom`), for two
 * reasons found by filming it (Dec 24, 2026):
 *
 *  - Its clock starts when the page is painted. A note that is slow to draw
 *    used to lose the first half of a 280 ms slide: the JavaScript clock had
 *    started before the first frame, which was drawn at the start and the
 *    second already half way across.
 *  - Nothing is left on the page afterwards. A transform that stayed, even
 *    one that moves nothing, would make the page the box that everything
 *    `position: fixed` inside a note is placed against: a picture opened to
 *    fill the window would fill the note's pane instead.
 */
export function PageSlide({
  pageKey,
  directionOf,
  enabled = true,
  after,
  children,
  testID,
}: {
  /** What page this is. A change of key is a navigation. */
  pageKey: string;
  /** Which way the change from one key to the next goes. */
  directionOf: (from: string, to: string) => SlideDirection;
  enabled?: boolean;
  /** The page that was on the screen before this slide was drawn, when there was one: the first page then arrives too. */
  after?: string;
  children: ReactNode;
  testID?: string;
}) {
  const reduced = useSharedReducedMotion();
  const { width } = useWindowDimensions();
  const arrival = pageArrival(width);
  const progress = useRef(new Animated.Value(1)).current;
  const offset = useRef(new Animated.Value(0)).current;
  const [waits] = useState(createPageWaits);
  const page = useRef<View | null>(null);
  // Kept while it is drawn again. An animated view lets go of its ref on every render and takes it back only after what
  // is inside it has run its own effects, and one of those may be asking for this page (`usePushedOver`).
  const hold = useCallback((node: View | null) => {
    if (node !== null) page.current = node;
  }, []);
  const byBrowser = Platform.OS === "web";
  // Read when a page arrives, not watched: turning a phone or dragging a window wider is not a navigation.
  const arrivalNow = useRef(arrival);
  arrivalNow.current = arrival;
  const arrived = useRef(after ?? pageKey);
  const shown = useRef(after ?? pageKey);
  const direction = useRef<SlideDirection>("none");
  if (shown.current !== pageKey) {
    direction.current = directionOf(shown.current, pageKey);
    shown.current = pageKey;
  }

  const arrive = useCallback<Arrive>(
    (from, ms) => {
      if (byBrowser) {
        progress.setValue(1);
        return arriveFrom(page.current, from, ms);
      }
      offset.setValue(from);
      progress.setValue(0);
      const run = Animated.timing(progress, { toValue: 1, duration: ms, easing: Easing.bezier(...motion.easeBezier), useNativeDriver: true });
      run.start();
      return () => run.stop();
    },
    [byBrowser, offset, progress],
  );

  // Before paint, so the new page is never drawn in place for a frame and then jumps away to slide in.
  useLayoutEffect(() => {
    const opened = arrived.current !== pageKey;
    arrived.current = pageKey;
    progress.setValue(1);
    if (!opened || !enabled || reduced || direction.current === "none") return undefined;
    const { travel, ms } = arrivalNow.current;
    let stop: (() => void) | undefined;
    const unheard = waits.whenDrawn(() => {
      stop = arrive(direction.current === "back" ? -travel : travel, ms);
    });
    const late = setTimeout(unheard, WAIT_MS);
    return () => {
      clearTimeout(late);
      unheard();
      stop?.();
    };
  }, [pageKey, enabled, reduced, progress, arrive, waits]);

  const moved = useMemo(
    () => (byBrowser ? null : { opacity: progress, transform: [{ translateX: Animated.multiply(offset, progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] })) }] }),
    [byBrowser, offset, progress],
  );
  return (
    <View style={styles.clip}>
      <Animated.View
        ref={hold}
        style={[styles.page, moved]}
        testID={testID}
      >
        <PageArrival.Provider value={waits}>
          <SlidingPage.Provider value={arrive}>{children}</SlidingPage.Provider>
        </PageArrival.Provider>
      </Animated.View>
    </View>
  );
}

/** The browser's own animation, which takes its transform away again when it ends or is stopped. Nothing off the web. */
export function arriveFrom(node: unknown, from: number, ms: number): (() => void) | undefined {
  const page = node as { animate?: (frames: object[], timing: object) => { cancel: () => void } } | null;
  if (page === null || typeof page.animate !== "function") return undefined;
  const run = page.animate(
    [
      { opacity: 0, transform: `translateX(${from}px)` },
      { opacity: 1, transform: "none" },
    ],
    { duration: ms, easing: motion.ease },
  );
  return () => run.cancel();
}

/*
  The arriving page starts a third of a screen to one side, and on the web a
  box that far out widens the document — measured at 436px on a 390px phone,
  and still that wide after the slide had finished, so the page could be
  dragged sideways (`htmlPreview.spec.ts`, "stays inside the note's own
  column"). `clip` rather than `hidden` because a `hidden` box is still a
  scroll container that focusing something inside can scroll; a `clip` one
  is not.
*/
export const CLIP: ViewStyle = Platform.OS === "web" ? ({ overflow: "clip" } as unknown as ViewStyle) : { overflow: "hidden" };

const styles = StyleSheet.create({ clip: { flex: 1, ...CLIP }, page: { flex: 1 } });
