import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, Platform, StyleSheet, View, type ModalProps, type ViewStyle } from "react-native";
import { arriveAlone, leaveBehind } from "../leaving";
import { useColors } from "../theme";
import { motion } from "../tokens/motion";
import { CLIP } from "./PageSlide";
import { useSharedReducedMotion } from "./Reveal";

/**
 * How a page with Close arrives and leaves (UI guide, section 6): what is on
 * it fades in where it is, rising 12, at the middle speed, and in a browser
 * fades away at the quick one, as a copy (`leaveBehind`). On iOS and Android
 * it goes at once. It never slides up from the bottom (section 5, call 9 A:
 * no bottom sheets).
 *
 * **Its ground does not fade.** It covers the app at once and is there until
 * the words on it are gone. Fading the whole page put two pages of words on
 * the screen at the same time, the note's and the page's, both readable (the
 * design review of Dec 24, 2026).
 *
 * It goes inside the platform `Modal` that holds the page, which is told to
 * stand still (`STILL_MODAL`).
 */
export function ArrivingPage({ children }: { children: ReactNode }) {
  const colors = useColors();
  const reduced = useSharedReducedMotion();
  // Asked once: turning the setting off while a page is open is no reason for the page to arrive again.
  const [still] = useState(reduced);
  const page = useRef<View>(null);
  const progress = useRef(new Animated.Value(still ? 1 : 0)).current;
  useLayoutEffect(() => {
    // Nothing with words on it is left fading over a page: the menu or question that opened it, say.
    arriveAlone("popup");
    const leaving = page.current;
    return () => leaveBehind(leaving, { part: { find: (within) => within.firstElementChild, fades: true } });
  }, []);
  useLayoutEffect(() => {
    if (still || arriving !== null) return undefined;
    const run = Animated.timing(progress, { toValue: 1, duration: motion.layoutMs, easing: Easing.bezier(...motion.easeBezier), useNativeDriver: true });
    run.start();
    return () => run.stop();
  }, [still, progress]);
  const rising = { opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [RISE, 0] }) }] };
  return (
    <View ref={page} style={[styles.ground, { backgroundColor: colors.ground }]}>
      {arriving !== null ? (
        <View style={[styles.page, !still && arriving.page]} testID="page-arriving">
          {children}
        </View>
      ) : (
        <Animated.View style={[styles.page, rising]} testID="page-arriving">
          {children}
        </Animated.View>
      )}
    </View>
  );
}

/** How far below its place it starts. */
const RISE = 12;

/**
 * What the `Modal` around a page is told: to stand still, because the page moves itself. In a browser it also holds no
 * sheet of its own: the page brings its ground (react-native-web paints a modal white otherwise, which is a flash on a
 * dark page).
 */
export const STILL_MODAL: Pick<ModalProps, "animationType" | "transparent"> = { animationType: "none", transparent: Platform.OS === "web" };

/** Made by `StyleSheet.create`, the only place react-native-web turns keyframes into a rule (see `Menu.web`). */
const arriving =
  Platform.OS === "web"
    ? StyleSheet.create({
        page: {
          animationKeyframes: { from: { opacity: 0, transform: `translateY(${RISE}px)` }, to: { opacity: 1, transform: "none" } },
          animationDuration: `${motion.layoutMs}ms`,
          animationTimingFunction: motion.ease,
        } as unknown as ViewStyle,
      })
    : null;

/* `clip` keeps a page 12 lower than it belongs from making the window scroll, and is no scroller itself (`PageSlide`). */
const styles = StyleSheet.create({ ground: { flex: 1, ...CLIP }, page: { flex: 1 } });
