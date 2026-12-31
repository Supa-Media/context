import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { space } from "../../../design/tokens";

/** A page's way on and its way out: the solid button first, on the left, the words beside it (UI guide, section 3). */
export function HostingFoot({ children }: { children: ReactNode }) {
  return <View style={styles.foot}>{children}</View>;
}

const styles = StyleSheet.create({
  foot: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x5 },
});
