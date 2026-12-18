import { useState, type ReactNode } from "react";
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { useColors } from "../theme";
import { SketchMark } from "./sketch/SketchMark";

/**
 * The "where you are" highlighter: a hand-drawn blue swipe behind the content
 * (`colors.hereWash`), shared by the file tree and the account menu. The swipe sits
 * behind the name only, never across the row. `seed` names the thing drawn
 * round, so it keeps one drawing. UI guide 4-layout-and-panels.
 */
export function HereMark({
  seed,
  children,
  style,
  testID,
}: {
  seed: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const colors = useColors();
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((prev) => (prev !== null && prev.width === width && prev.height === height ? prev : { width, height }));
  };

  return (
    <View onLayout={onLayout} testID={testID} style={[styles.wrap, style]}>
      {size === null ? null : (
        // The swipe reaches a few points past the name at both ends, as in the mock (-3 to +4), where
        // a marker drawn on the name's own box would start inside its first letter.
        <View pointerEvents="none" style={styles.reach}>
          <SketchMark look="marker" width={size.width + REACH * 2} height={size.height} color={colors.hereWash} seed={seed} markerOpacity={0.92} />
        </View>
      )}
      {children}
    </View>
  );
}

/** How far the swipe runs past the name on each side. */
const REACH = 5;

const styles = StyleSheet.create({
  wrap: {
    position: "relative",
    // Centred on the row, like the glyph beside it.
    alignSelf: "center",
    flexShrink: 1,
    minWidth: 0,
  },
  reach: { position: "absolute", top: 0, bottom: 0, left: -REACH },
});
