import { Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import { densityFor } from "../../app/frame";

/**
 * The room round a small control that a thumb may land on, in a phone's
 * browser. The apps take `hitSlop`; the web drops it, so this draws an empty
 * box past the control's edges, inside the pressable, and a tap on it is a tap
 * on the control. Never on a computer, where a pointer hits what it sees.
 */
export function TouchSlop({ y, x = 0 }: { y: number; x?: number }) {
  const phone = densityFor(useWindowDimensions().width) === "compact";
  if (Platform.OS !== "web" || !phone || (y <= 0 && x <= 0)) return null;
  return <View aria-hidden style={[styles.box, { top: -y, bottom: -y, left: -x, right: -x }]} />;
}

const styles = StyleSheet.create({ box: { position: "absolute" } });
