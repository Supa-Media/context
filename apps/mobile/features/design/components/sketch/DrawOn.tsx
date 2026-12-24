import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { motion } from "../../tokens/motion";
import { useSharedReducedMotion } from "../Reveal";

/**
 * A mark drawn on from left to right, as a hand would make it: the drawing holds still and what covers it moves away.
 *
 * `plays` is read once, as the mark appears; a mark that was already there is drawn whole. It takes no press.
 */
export function DrawOn({
  width,
  height,
  plays,
  ms,
  children,
  style,
  testID,
}: {
  width: number;
  height: number;
  plays: boolean;
  /** `highlightMs` for the highlighter; a mark that answers a change takes one of the quick speeds. */
  ms: number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const reduced = useSharedReducedMotion();
  const [playing] = useState(plays);
  const drawn = useRef(new Animated.Value(playing ? 0 : 1)).current;

  useEffect(() => {
    if (!playing || reduced) return;
    const run = Animated.timing(drawn, { toValue: 1, duration: ms, easing: Easing.bezier(...motion.easeBezier), useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [playing, reduced, ms, drawn]);

  return (
    <Animated.View
      pointerEvents="none"
      testID={testID}
      style={[styles.clip, { height, width: reduced ? width : drawn.interpolate({ inputRange: [0, 1], outputRange: [0, width] }) }, style]}
    >
      <View style={{ width, height }}>{children}</View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({ clip: { overflow: "hidden" } });
