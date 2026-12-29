import { useRef, useState } from "react";
import { StyleSheet, View, useWindowDimensions, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { gradient } from "../../design/css";
import { layout, space } from "../../design/tokens";
import { useColors } from "../../design/theme";
import { barRoomFor } from "./barRoom";

/*
  A list fades into the page before it reaches the keys over it or the bar under it, so no row is read through either.
  Each runs from the ground to the ground with nothing of it, and not to `transparent`, which is black with nothing of
  it on a phone.
*/

/** Over the bar of tabs. */
export function FootFade({ over = 0 }: { /** What else stands over the bar. */ over?: number }) {
  const { ground } = useColors();
  const height = barRoomFor(useSafeAreaInsets().bottom) + over;
  return <View aria-hidden pointerEvents="none" style={[styles.foot, { height }, gradient(`linear-gradient(to bottom, ${ground}00 0px, ${ground} 24px)`)]} />;
}

/** Under a page's top keys, or under the phone's own clock where the page has none. */
export function HeadFade({ keys = true, padded = false, style }: { keys?: boolean; /** The page already starts under the phone's own clock. */ padded?: boolean; style?: ViewStyle }) {
  const { ground } = useColors();
  const { top } = useSafeAreaInsets();
  const solid = (padded ? 0 : top) + (keys ? layout.phoneTopBar - space.x1 : 0);
  const height = solid + space.x3;
  return <View aria-hidden pointerEvents="none" style={[styles.head, { height }, gradient(`linear-gradient(to bottom, ${ground} ${solid}px, ${ground}00 ${height}px)`), style]} testID="phone-head-fade" />;
}

/** The same, put down beside a key in the console's own bar: it finds the screen's corner from there. */
export function HeadFadeFromKey() {
  const { width } = useWindowDimensions();
  const corner = useRef<View | null>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const measure = () => corner.current?.measureInWindow((x, y) => setAt((was) => (was.x === x && was.y === y ? was : { x, y })));
  return (
    <View ref={corner} onLayout={measure} style={styles.corner} pointerEvents="none">
      <HeadFade style={{ left: -at.x, top: -at.y, right: undefined, width }} />
    </View>
  );
}

const styles = StyleSheet.create({
  foot: { position: "absolute", left: 0, right: 0, bottom: 0 },
  head: { position: "absolute", top: 0, left: 0, right: 0 },
  corner: { position: "absolute", left: 0, top: 0, width: 0, height: 0 },
});
