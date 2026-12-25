import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

/** The console under a tab that lies over it: still there and as it was left, but not read out or pressed. */
export function Covered({ covered, children }: { covered: boolean; children: ReactNode }) {
  return (
    <View style={styles.fill} accessibilityElementsHidden={covered} importantForAccessibility={covered ? "no-hide-descendants" : "auto"}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1, minHeight: 0 } });
