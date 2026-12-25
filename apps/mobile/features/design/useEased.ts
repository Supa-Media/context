import { useEffect, useRef } from "react";
import { Animated, Easing, Platform, type ViewStyle } from "react-native";
import { useSharedReducedMotion } from "./components/Reveal";
import { motion } from "./tokens/motion";

/**
 * 1 while `on` and 0 while not, easing between the two in `ms` on the app's one curve (UI guide, section 6).
 *
 * What is already on when it is first drawn is simply on: only a change moves. Under reduced motion every change is
 * instant. The value drives colours and widths as well as transforms, so it stays off the native driver.
 */
export function useEased(on: boolean, ms: number, after = 0): Animated.Value {
  const reduced = useSharedReducedMotion();
  const value = useRef(new Animated.Value(on ? 1 : 0)).current;
  const at = useRef(on);
  useEffect(() => {
    if (at.current === on) return;
    at.current = on;
    if (reduced) {
      value.setValue(on ? 1 : 0);
      return;
    }
    // Only turning on waits its turn: what goes, goes at once.
    const run = Animated.timing(value, {
      toValue: on ? 1 : 0,
      duration: ms,
      delay: on ? after : 0,
      easing: Easing.bezier(...motion.easeBezier),
      useNativeDriver: false,
    });
    run.start();
  }, [on, reduced, ms, after, value]);
  return value;
}

/**
 * Whether `on` turned on while this was already on the screen, so a mark drawn only while something is picked can tell
 * a pick just made from one that was there when the page opened.
 */
export function useTurnedOn(on: boolean): boolean {
  const wasOff = useRef(false);
  useEffect(() => {
    if (!on) wasOff.current = true;
  });
  return on && wasOff.current;
}

/**
 * A press or a hover easing under the finger, in a browser. On iOS and Android there is nothing to ease with here and
 * the change is at once.
 */
export function useQuickEase(): ViewStyle | null {
  const reduced = useSharedReducedMotion();
  return Platform.OS === "web" && !reduced ? QUICK : null;
}

const QUICK = {
  transitionProperty: "background-color, opacity, transform",
  transitionDuration: `${motion.quickMs}ms`,
  transitionTimingFunction: motion.ease,
} as unknown as ViewStyle;
