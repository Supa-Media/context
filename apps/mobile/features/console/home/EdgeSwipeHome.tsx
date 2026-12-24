import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { Animated, Easing, PanResponder, Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import { usePageSwipe } from "../../app/appFrame/pageSwipe";
import { CLIP } from "../../design/components/PageSlide";
import { useSharedReducedMotion } from "../../design/components/Reveal";
import { useTheme } from "../../design/theme";
import { motion } from "../../design/tokens/motion";

/** How far in from the left edge a swipe has to start to count (pt). */
export const EDGE_ZONE = 28;
/** How far right it has to travel before it is a swipe and not a tap (pt). */
const CLAIM_AFTER = 12;
/** Let go with the page this far across the screen and it goes. */
export const GOES_PAST = 0.4;
/** Let go moving faster than this and it goes wherever it is (pt a millisecond), once it has moved at all. */
const FLICK = 0.5;
const FLICK_AFTER = 24;
/** A finger that has been still this long (ms) is not flicking, however fast it got there. */
const STILL_AFTER = 80;
/** How far past the screen's edge the page settles, so its shadow has gone too when it is let go of (pt). */
const SHADOW_CLEARS = 32;
/** How far to the left Home waits, as a share of the screen, and how faint it is there. */
const HOME_WAITS = 0.25;
const HOME_FAINT = 0.45;

/**
 * Whether a horizontal move that began at `startX` is the go-Home swipe yet:
 * from the left edge, rightward, and more across than down — so a scroll that
 * drifts sideways, or a table scrolled by its middle, stays theirs.
 */
export function claimsEdgeSwipe(startX: number, dx: number, dy: number): boolean {
  return startX <= EDGE_ZONE && dx > CLAIM_AFTER && Math.abs(dy) < dx;
}

/** Whether a page let go `across` points along, moving at `speed`, goes Home or comes back. A flick says which. */
export function swipeGoesHome(across: number, width: number, speed: number): boolean {
  if (speed < -FLICK) return false;
  return across > width * GOES_PAST || (speed > FLICK && across > FLICK_AFTER);
}

/**
 * A swipe in from the left edge of any page below Home goes straight Home.
 *
 * The owner, 2026-10-16, after ‹ became one level per press: *"swipe to the
 * left and long press back ... let's add both"*. Holding ‹ is the other way
 * (`PhoneBack`). The swipe starts at the edge only, the way the system's own
 * back swipe does, so anything a page scrolls sideways keeps working.
 *
 * **The page follows the finger** (the motion guide, Dec 24, 2026; it used to
 * wait for the finger to lift and then jump). It is pulled off like a sheet of
 * paper, its bar with it (`PageSwipe`), and Home is under it, coming up from
 * the left as it is uncovered. Let go past 40% of the way, or with a flick, and
 * it goes; otherwise it comes back. Either way it settles at the middle speed.
 *
 * Home is drawn under the page only while it is being pulled, and takes no
 * touch there: going Home is still the same step ‹ takes, made once the page
 * is off the screen, and the Home that opens then is where the drawn one was.
 *
 * `onHome` absent (Home itself) claims nothing. The boxes stay either way, so
 * stepping off Home does not remount the page (and lose its `PageSlide`).
 */
export function EdgeSwipeHome({
  onHome,
  home,
  pageKey,
  landed,
  children,
}: {
  /** Go Home. `false` when the page would not be left (a draft that cannot be saved), and it comes back. */
  onHome?: () => boolean;
  /** Home as it will be, drawn under the page. */
  home?: ReactNode;
  /** The page on the screen. When it changes the swipe is over, whoever changed it. */
  pageKey: string;
  /** Set while Home arrives by a swipe: it is already in place, so it does not slide in as well. */
  landed?: RefObject<boolean>;
  children: ReactNode;
}) {
  const { colors, shadows } = useTheme();
  const { width } = useWindowDimensions();
  const reduced = useSharedReducedMotion();
  const { across, active, setActive, homeBars } = usePageSwipe();
  const box = useRef<View>(null);
  const now = useRef({ onHome, width, reduced });
  now.current = { onHome, width, reduced };
  /** The finger has the page, or it is on its way to one side: another swipe waits. */
  const pulling = useRef(false);
  const settling = useRef(false);
  const movedAt = useRef(0);

  const responder = useMemo(() => {
    const over = () => {
      settling.current = false;
      setActive(false);
    };
    const settle = (to: number, then: () => void) => {
      settling.current = true;
      if (now.current.reduced) {
        across.setValue(to);
        then();
        return;
      }
      Animated.timing(across, {
        toValue: to,
        duration: motion.layoutMs,
        easing: Easing.bezier(...motion.easeBezier),
        useNativeDriver: Platform.OS !== "web",
      }).start(({ finished }) => {
        if (finished) then();
      });
    };
    const comeBack = () => settle(0, over);
    const goHome = () => {
      if (landed) landed.current = true;
      if (now.current.onHome?.() === true) return;
      if (landed) landed.current = false;
      comeBack();
    };
    const letGo = (goes: boolean) => {
      if (!pulling.current) return;
      pulling.current = false;
      if (goes) settle(now.current.width + SHADOW_CLEARS, goHome);
      else comeBack();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (event, gesture) =>
        now.current.onHome !== undefined &&
        !settling.current &&
        claimsEdgeSwipe(event.nativeEvent.pageX - gesture.dx, gesture.dx, gesture.dy),
      onPanResponderGrant: () => {
        pulling.current = true;
        across.setValue(0);
        setActive(true);
      },
      onPanResponderMove: (_, gesture) => {
        movedAt.current = Date.now();
        // `dx` counts from where the swipe was claimed, so the page never starts with a jump.
        if (pulling.current) across.setValue(Math.max(0, gesture.dx));
      },
      onPanResponderRelease: (_, gesture) => {
        // The speed is the last move's, which may be a while ago.
        const speed = Date.now() - movedAt.current > STILL_AFTER ? 0 : gesture.vx;
        letGo(swipeGoesHome(gesture.dx, now.current.width, speed));
      },
      onPanResponderTerminate: () => letGo(false),
      onPanResponderTerminationRequest: () => false,
    });
  }, [across, landed, setActive]);

  // Before paint: the page that opens is drawn in place in the frame the pulled one is let go of.
  useLayoutEffect(
    () => () => {
      pulling.current = false;
      settling.current = false;
      across.stopAnimation();
      across.setValue(0);
      setActive(false);
      if (landed) landed.current = false;
    },
    [pageKey, across, landed, setActive],
  );

  // A browser would go on scrolling the page up and down under a finger that is pulling it across.
  useEffect(() => {
    const node = box.current as unknown as Partial<HTMLElement> | null;
    if (Platform.OS !== "web" || typeof node?.addEventListener !== "function") return;
    const hold = (event: TouchEvent) => {
      if (pulling.current && event.cancelable) event.preventDefault();
    };
    node.addEventListener("touchmove", hold, { passive: false });
    return () => node.removeEventListener?.("touchmove", hold);
  }, []);

  // The page answers the finger first and Home, which may be a long list, is drawn straight after. Not with
  // `useDeferredValue`: every move of the finger put that off again, and on a slow phone Home was never there.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(active), [active]);
  const drawn = active && ready;
  const share = across.interpolate({ inputRange: [0, width], outputRange: [0, 1], extrapolate: "clamp" });
  return (
    <View ref={box} style={styles.clip} {...responder.panHandlers} testID="edge-swipe-home">
      {drawn ? (
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {
              pointerEvents: "none",
              opacity: share.interpolate({ inputRange: [0, 1], outputRange: [HOME_FAINT, 1] }),
              transform: [{ translateX: share.interpolate({ inputRange: [0, 1], outputRange: [-width * HOME_WAITS, 0] }) }],
            },
          ]}
          aria-hidden
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
          testID="edge-swipe-under"
        >
          {home}
          {homeBars}
        </Animated.View>
      ) : null}
      <Animated.View
        style={[
          styles.fill,
          active ? { backgroundColor: colors.noteSheet, boxShadow: shadows.page, transform: [{ translateX: across }] } : null,
        ]}
        testID="edge-swipe-page"
      >
        {children}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  // A page on its way off must not make the window wider (`PageSlide`'s `CLIP`).
  clip: { flex: 1, minHeight: 0, ...CLIP },
});
