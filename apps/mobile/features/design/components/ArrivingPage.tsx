import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Platform, StyleSheet, View, type ModalProps, type ViewStyle } from "react-native";
import { arriveAlone, leaveBehind } from "../leaving";
import { useColors } from "../theme";
import { motion } from "../tokens/motion";
import { useSharedReducedMotion } from "./Reveal";

/**
 * How a page with Close arrives and leaves, in a browser (UI guide, section 6):
 * what is on it fades in where it is, rising 12, at the middle speed, and fades
 * away at the quick one, as a copy (`leaveBehind`). It never slides up from the
 * bottom (section 5, call 9 A: no bottom sheets).
 *
 * **Its ground does not fade.** It covers the app at once and is there until
 * the words on it are gone. Fading the whole page put two pages of words on
 * the screen at the same time, the note's and the page's, both readable (the
 * design review of Dec 24, 2026).
 *
 * It goes inside the platform `Modal` that holds the page, which is told to
 * stand still there (`modalMotion`). On iOS and Android it is only its
 * children: the `Modal` moves the page there.
 */
export function ArrivingPage({ children }: { children: ReactNode }) {
  const colors = useColors();
  const reduced = useSharedReducedMotion();
  // Asked once: turning the setting off while a page is open is no reason for the page to arrive again.
  const [still] = useState(reduced);
  const page = useRef<View>(null);
  useLayoutEffect(() => {
    // Nothing with words on it is left fading over a page: the menu or question that opened it, say.
    arriveAlone("popup");
    const leaving = page.current;
    return () => leaveBehind(leaving, { part: { find: (within) => within.firstElementChild, fades: true } });
  }, []);
  if (arriving === null) return <>{children}</>;
  return (
    <View ref={page} style={[styles.ground, { backgroundColor: colors.ground }]}>
      <View style={[styles.page, !still && arriving.page]} testID="page-arriving">
        {children}
      </View>
    </View>
  );
}

/**
 * What the `Modal` around a page is told. In a browser it stands still and
 * holds no sheet of its own: the page brings its ground (react-native-web
 * paints a modal white otherwise, which is a flash on a dark page). Elsewhere
 * the platform moves the page its own way.
 */
export function modalMotion(native: "slide" | "fade", reduced: boolean): Pick<ModalProps, "animationType" | "transparent"> {
  if (arriving !== null) return { animationType: "none", transparent: true };
  return { animationType: reduced ? "none" : native };
}

/** Made by `StyleSheet.create`, the only place react-native-web turns keyframes into a rule (see `Menu.web`). */
const arriving =
  Platform.OS === "web"
    ? StyleSheet.create({
        page: {
          animationKeyframes: { from: { opacity: 0, transform: "translateY(12px)" }, to: { opacity: 1, transform: "none" } },
          animationDuration: `${motion.layoutMs}ms`,
          animationTimingFunction: motion.ease,
        } as unknown as ViewStyle,
      })
    : null;

/* `clip` keeps a page 12 lower than it belongs from making the window scroll, and is no scroller itself (`PageSlide`). */
const CLIP: ViewStyle = Platform.OS === "web" ? ({ overflow: "clip" } as unknown as ViewStyle) : { overflow: "hidden" };
const styles = StyleSheet.create({ ground: { flex: 1, ...CLIP }, page: { flex: 1 } });
