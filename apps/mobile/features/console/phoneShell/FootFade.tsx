import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { gradient } from "../../design/css";
import { useColors } from "../../design/theme";
import { barRoomFor } from "./barRoom";

/** A list fades into the page before it reaches the bar of tabs, so no row is read through it. */
export function FootFade() {
  const colors = useColors();
  const height = barRoomFor(useSafeAreaInsets().bottom);
  // The ground with nothing of it, and not `transparent`, which is black with nothing of it on a phone.
  return <View aria-hidden pointerEvents="none" style={[styles.fade, { height }, gradient(`linear-gradient(to bottom, ${colors.ground}00 0px, ${colors.ground} 24px)`)]} />;
}

const styles = StyleSheet.create({ fade: { position: "absolute", left: 0, right: 0, bottom: 0 } });
