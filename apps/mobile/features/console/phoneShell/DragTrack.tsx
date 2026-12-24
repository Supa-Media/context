import { useEffect, useMemo } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { motion } from "../../design/tokens";
import { useThemedStyles, type Colors } from "../../design/theme";
import { useReducedMotion } from "../../design/useReducedMotion";
import { claimOf, FILES_SHARE, follow, rangeOf, settle, TOOLS_SHARE } from "./drag";
import type { DragTrackProps, Side } from "./dragTrackContract";
import { useKeyboardUp } from "./useKeyboardUp";

/**
 * The phone app's half of the swipe: the finger is read and the page moved on the gesture thread, so a drag keeps up
 * while the app's own thread is busy opening a note. `DragTrack.web.tsx` is the browser's half; `drag.ts` the rules.
 */
export function DragTrack({ side, onSide, left, right, canLeft, canRight, children }: DragTrackProps) {
  const styles = useThemedStyles(makeStyles);
  const reduced = useReducedMotion();
  const { width } = useWindowDimensions();
  const leftWidth = Math.round(width * FILES_SHARE);
  const rightWidth = Math.round(width * TOOLS_SHARE);
  const typing = useKeyboardUp();
  const enabled = side !== "page" || !typing;
  const resting = side === "left" && canLeft ? leftWidth : side === "right" && canRight ? -rightWidth : 0;

  const x = useSharedValue(resting);
  const from = useSharedValue(0);
  const began = useSharedValue({ x: 0, y: 0 });
  const range = useSharedValue<[number, number]>([0, 0]);
  const timing = useMemo(() => ({ duration: reduced ? 0 : motion.layoutMs, easing: Easing.bezier(...motion.easeBezier) }), [reduced]);

  useEffect(() => {
    x.value = withTiming(resting, timing);
  }, [resting, timing, x]);

  const drag = useMemo(
    () =>
      Gesture.Pan()
        .enabled(enabled)
        .manualActivation(true)
        .onTouchesDown((event) => {
          const touch = event.allTouches[0];
          if (touch !== undefined) began.value = { x: touch.absoluteX, y: touch.absoluteY };
          from.value = x.value;
        })
        .onTouchesMove((event, manager) => {
          const touch = event.allTouches[0];
          if (touch === undefined) return;
          const dx = touch.absoluteX - began.value.x;
          const claim = claimOf(dx, touch.absoluteY - began.value.y);
          if (claim === "wait") return;
          const next = rangeOf(from.value, dx, canLeft ? leftWidth : 0, canRight ? rightWidth : 0);
          range.value = next;
          if (claim === "scroll" || next[0] === next[1]) manager.fail();
          else manager.activate();
        })
        .onUpdate((event) => {
          x.value = follow(from.value, event.translationX, range.value);
        })
        .onEnd((event) => {
          // The gesture reports points a second; the rules are in points a millisecond.
          const to = settle(x.value, event.velocityX / 1000, leftWidth, rightWidth);
          x.value = withTiming(to, timing);
          runOnJS(onSide)((to > 0 ? "left" : to < 0 ? "right" : "page") as Side);
        }),
    [enabled, canLeft, canRight, leftWidth, rightWidth, timing, onSide, x, from, began, range],
  );

  const moved = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const shaded = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.abs(x.value) / (x.value < 0 ? rightWidth : leftWidth)) }));
  const covered = resting !== 0;
  return (
    <GestureHandlerRootView style={styles.root}>
      <GestureDetector gesture={drag}>
        <Animated.View style={[styles.track, moved]} testID="phone-track">
          <View style={styles.page} importantForAccessibility={covered ? "no-hide-descendants" : "auto"} accessibilityElementsHidden={covered}>
            {children}
          </View>
          <Animated.View style={[styles.scrim, shaded]} pointerEvents={covered ? "auto" : "none"}>
            <Pressable style={styles.page} onPress={() => onSide("page")} accessibilityRole="button" accessibilityLabel="Back to the page" testID="phone-scrim" />
          </Animated.View>
          <View style={[styles.drawer, { width: leftWidth, left: -leftWidth }]} accessibilityElementsHidden={side !== "left"} testID="phone-files">
            {left}
          </View>
          <View style={[styles.drawer, { width: rightWidth, right: -rightWidth }]} accessibilityElementsHidden={side !== "right"} testID="phone-tools">
            {right}
          </View>
        </Animated.View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    root: { flex: 1, overflow: "hidden" },
    track: { flex: 1 },
    page: { flex: 1 },
    scrim: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: colors.scrim },
    drawer: { position: "absolute", top: 0, bottom: 0, backgroundColor: colors.surface2 },
  });
