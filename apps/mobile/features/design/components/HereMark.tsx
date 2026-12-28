import { useState, type ReactNode } from "react";
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { useColors } from "../theme";
import { motion } from "../tokens/motion";
import { DrawOn } from "./sketch/DrawOn";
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
  picked = false,
  testID,
}: {
  seed: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Marks that replace one another (the tree's open note, the account menu's workspace) share a group. */
  group?: string;
  /** Turned on by somebody just now, so it swipes on even as the first of its group (`useTurnedOn`). */
  picked?: boolean;
  testID?: string;
}) {
  const colors = useColors();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [fresh] = useState(() => claimSwipe(group, seed) || picked);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((prev) => (prev !== null && prev.width === width && prev.height === height ? prev : { width, height }));
  };

  return (
    <View onLayout={onLayout} testID={testID} style={[styles.wrap, style]}>
      {size === null ? null : (
        // The swipe reaches a few points past the name at both ends, as in the mock (-3 to +4), where
        // a marker drawn on the name's own box would start inside its first letter. The clip runs
        // `BLEED` past that, where `SketchMark` draws its ragged ends.
        <DrawOn
          plays={fresh}
          ms={motion.highlightMs}
          width={size.width + REACH * 2 + BLEED * 2}
          height={size.height + BLEED * 2}
          testID={testID === undefined ? undefined : `${testID}-swipe`}
          style={styles.clip}
        >
          <View style={styles.inset}>
            <SketchMark look="marker" width={size.width + REACH * 2} height={size.height} color={colors.pickWash} seed={seed} markerOpacity={0.92} />
          </View>
        </DrawOn>
      )}
      {children}
    </View>
  );
}

const lastDrawn = new Map<string, string>();

/**
 * Whether a mark arriving on `seed` in `group` is new there, and so swipes on.
 * Every change of seed is new. The first mark of a group is not: it is where
 * you were when the page opened. Nor is the same seed drawn again, a row
 * remounted by scrolling.
 */
export function claimSwipe(group: string, seed: string): boolean {
  const fresh = lastDrawn.has(group) && lastDrawn.get(group) !== seed;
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
  clip: { position: "absolute", top: -BLEED, left: -REACH - BLEED },
  inset: { position: "absolute", top: BLEED, left: BLEED },
});
