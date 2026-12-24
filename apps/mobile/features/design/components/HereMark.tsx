import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { useColors } from "../theme";
import { motion } from "../tokens/motion";
import { useReducedMotion } from "../useReducedMotion";
import { SketchMark } from "./sketch/SketchMark";

/**
 * The "where you are" highlighter: a hand-drawn swipe behind the content in the
 * pick's wash (`colors.pickWash`), yellow on paper and blue on the dark board,
 * the same as a chosen row in Settings (Sayo, 2026-12-23: "for light mode ... the
 * highlights are yellow, similar to what we do for settings"). Shared by the
 * file tree and the account menu. The swipe sits behind the name only, never
 * across the row. `seed` names the thing drawn round, so it keeps one drawing.
 * UI guide 4-layout-and-panels.
 *
 * It swipes on left to right when it arrives on something new (UI guide 2 and
 * 6: "a highlight swipes on"), and it takes its time: `highlightMs`, the one
 * slow speed in the app (Dev, 2026-12-24). The mark it replaces goes at once. A mark that was
 * already there is simply there: a row scrolled out and back, or redrawn with
 * the same seed, does not play it again. Reduced motion draws it at once.
 */
export function HereMark({
  seed,
  children,
  style,
  group = "here",
  testID,
}: {
  seed: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Marks that replace one another (the tree's open note, the account menu's workspace) share a group. */
  group?: string;
  testID?: string;
}) {
  const colors = useColors();
  const reduced = useReducedMotion();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [fresh] = useState(() => claimSwipe(group, seed));
  const progress = useRef(new Animated.Value(fresh ? 0 : 1)).current;

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((prev) => (prev !== null && prev.width === width && prev.height === height ? prev : { width, height }));
  };

  const measured = size !== null;
  useEffect(() => {
    // `useReducedMotion` starts true until it knows; the swipe waits for a false.
    if (!fresh || !measured || reduced) return;
    const run = Animated.timing(progress, { toValue: 1, duration: motion.highlightMs, easing: Easing.bezier(...motion.easeBezier), useNativeDriver: false });
    run.start();
    return () => run.stop();
  }, [fresh, measured, reduced, progress]);

  const full = size === null ? 0 : size.width + REACH * 2 + BLEED * 2;
  const width = reduced ? full : progress.interpolate({ inputRange: [0, 1], outputRange: [0, full] });

  return (
    <View onLayout={onLayout} testID={testID} style={[styles.wrap, style]}>
      {size === null ? null : (
        // The swipe reaches a few points past the name at both ends, as in the mock (-3 to +4), where
        // a marker drawn on the name's own box would start inside its first letter. The clip runs
        // `BLEED` past that, where `SketchMark` draws its ragged ends.
        <Animated.View pointerEvents="none" testID={testID === undefined ? undefined : `${testID}-swipe`} style={[styles.clip, { width, height: size.height + BLEED * 2 }]}>
          <View style={styles.inset}>
            <SketchMark look="marker" width={size.width + REACH * 2} height={size.height} color={colors.pickWash} seed={seed} markerOpacity={0.92} />
          </View>
        </Animated.View>
      )}
      {children}
    </View>
  );
}

const lastDrawn = new Map<string, string>();

/**
 * Whether a mark arriving on `seed` in `group` is new there, and so swipes on.
 * The first mark of a group and every change of seed are new; the same seed
 * drawn again (a row remounted by scrolling) is not.
 */
export function claimSwipe(group: string, seed: string): boolean {
  const fresh = lastDrawn.get(group) !== seed;
  lastDrawn.set(group, seed);
  return fresh;
}

/** How far the swipe runs past the name on each side. */
const REACH = 5;
/** `SketchMark`'s own room round its box. */
const BLEED = 4;

const styles = StyleSheet.create({
  wrap: {
    position: "relative",
    // Centred on the row, like the glyph beside it.
    alignSelf: "center",
    flexShrink: 1,
    minWidth: 0,
  },
  clip: { position: "absolute", top: -BLEED, left: -REACH - BLEED, overflow: "hidden" },
  inset: { position: "absolute", top: BLEED, left: BLEED },
});
