import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { motion } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { useReducedMotion } from "../../design/useReducedMotion";
import { claimOf, goesBack } from "./drag";
import type { PushedPageProps } from "./pushedPageContract";
import { useKeyboardUp } from "./useKeyboardUp";

/** The phone app's half of `PushedPage.web.tsx`: the same page and rules, moved on the gesture thread. */
export function PushedPage({ over, onBack, children }: PushedPageProps) {
  const styles = useThemedStyles(makeStyles);
  const reduced = useReducedMotion();
  const { width } = useWindowDimensions();
  const typing = useKeyboardUp();
  const shown = over !== null;
  // The page that was on top, kept drawn until it is off the screen.
  const kept = useRef<ReactNode>(null);
  const [gone, setGone] = useState(!shown);
  if (over !== null) kept.current = over;
  const x = useSharedValue(shown ? 0 : width);
  const began = useSharedValue({ x: 0, y: 0 });
  const timing = useMemo(() => ({ duration: reduced ? 0 : motion.crossMs, easing: Easing.bezier(...motion.easeBezier) }), [reduced]);

  useEffect(() => {
    if (shown) setGone(false);
    x.value = withTiming(shown ? 0 : width, timing, (done) => {
      if (done && !shown) runOnJS(setGone)(true);
    });
  }, [shown, width, timing, x]);

  const back = useRef(onBack);
  back.current = onBack;
  const still = useRef(shown);
  still.current = shown;
  const drag = useMemo(() => {
    const step = () => {
      back.current();
      // Still a page on top once that has been drawn: it was one step of several, and this one takes its place.
      requestAnimationFrame(() => {
        if (still.current) x.value = withTiming(0, timing);
      });
    };
    return Gesture.Pan()
      .enabled(shown && !typing)
      .manualActivation(true)
      .onTouchesDown((event) => {
        const touch = event.allTouches[0];
        if (touch !== undefined) began.value = { x: touch.absoluteX, y: touch.absoluteY };
      })
      .onTouchesMove((event, manager) => {
        const touch = event.allTouches[0];
        if (touch === undefined) return;
        const dx = touch.absoluteX - began.value.x;
        const claim = claimOf(dx, touch.absoluteY - began.value.y);
        if (claim === "wait") return;
        if (claim === "scroll" || dx < 0) manager.fail();
        else manager.activate();
      })
      .onUpdate((event) => {
        x.value = Math.max(0, Math.min(width, event.translationX));
      })
      .onEnd((event) => {
        // The gesture reports points a second; the rules are in points a millisecond.
        if (goesBack(x.value, event.velocityX / 1000, width)) runOnJS(step)();
        else x.value = withTiming(0, timing);
      });
  }, [shown, typing, width, timing, x, began]);

  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const shaded = useAnimatedStyle(() => ({ opacity: 1 - x.value / width }));
  const drawn = over ?? (gone ? null : kept.current);
  return (
    <GestureHandlerRootView style={styles.root}>
      <View style={styles.fill} importantForAccessibility={shown ? "no-hide-descendants" : "auto"} accessibilityElementsHidden={shown}>
        {children}
      </View>
      {drawn === null ? null : (
        <>
          <Animated.View style={[styles.shade, shaded]} pointerEvents="none" />
          <GestureDetector gesture={drag}>
            <Animated.View style={[styles.page, moved]} testID="phone-pushed">
              {drawn}
            </Animated.View>
          </GestureDetector>
        </>
      )}
    </GestureHandlerRootView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1, overflow: "hidden" },
    fill: { flex: 1 },
    shade: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.scrim },
    page: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.noteSheet },
  });
