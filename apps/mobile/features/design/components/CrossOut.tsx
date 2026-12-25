import { useEffect, useState, type ReactNode } from "react";
import { Animated, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { radii } from "../tokens";
import { useColors } from "../theme";
import { useEased } from "../useEased";

/**
 * One line of words, crossed out in pencil when `on` turns true: the line runs through them from the left, a hair off
 * level (UI guide, section 6), and no further off on a long name than on a short one. Words already crossed out when they are drawn stay as they are. The caller greys them.
 */
export function CrossOut({
  on,
  ms,
  after,
  arrives = false,
  children,
  style,
  testID,
}: {
  on: boolean;
  ms: number;
  /** How long the line waits, for a tick to finish first. */
  after?: number;
  /** Drawn only once the words are to go, so the line is drawn on as it appears. */
  arrives?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const colors = useColors();
  const [crossed, setCrossed] = useState(on && !arrives);
  useEffect(() => setCrossed(on), [on]);
  const drawn = useEased(crossed, ms, after);
  const [width, setWidth] = useState(0);
  const tilt = width === 0 ? 0 : -Math.min(MOST_TILT, (MOST_RISE / width) * (180 / Math.PI));
  return (
    <View style={[styles.words, style]} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {children}
      <Animated.View
        aria-hidden
        testID={testID}
        style={[styles.line, { backgroundColor: colors.muted, opacity: on ? 1 : 0, transform: [{ rotate: `${tilt}deg` }, { scaleX: drawn }] }]}
      />
    </View>
  );
}

/** The pencil line's slope in degrees, and the most it climbs from end to end in points. */
const MOST_TILT = 0.5;
const MOST_RISE = 1.5;

const styles = StyleSheet.create({
  words: { flexShrink: 1, minWidth: 0, alignSelf: "center" },
  line: { pointerEvents: "none", position: "absolute", left: -3, right: -3, top: "54%", height: 1.5, borderRadius: radii.pill, transformOrigin: "0% 50%" },
});
