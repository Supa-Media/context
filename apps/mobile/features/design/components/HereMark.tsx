import { useState, type ReactNode } from "react";
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { useColors } from "../theme";
import { SketchMark } from "./sketch/SketchMark";

/**
 * The "where you are" highlighter: a hand-drawn blue swipe behind the content
 * (`colors.hereWash`), shared by the file tree and the account menu. The swipe sits
 * behind the name only, never across the row. `seed` names the thing drawn
 * round, so it keeps one drawing. Drawn opaque, so the token is the colour seen
 * (#C3CDFA light, #2E45BF dark). UI guide 4-layout-and-panels.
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
        <SketchMark look="marker" width={size.width} height={size.height} color={colors.hereWash} seed={seed} opaque />
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "relative",
    alignSelf: "flex-start",
    flexShrink: 1,
    minWidth: 0,
  },
});
