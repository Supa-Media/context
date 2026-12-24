/** One headed part of the details beside a chat, and a row in it: what it is on the left, what it says on the right. */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { useMailLook } from "./look";

export function Section({ head, children, testID }: { head: string; children: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <View style={styles.section} testID={testID}>
      <Text role="heading" aria-level={3} style={[styles.head, { fontSize: look.meta }]}>{head}</Text>
      {children}
    </View>
  );
}

export function Fact({ label, value, testID }: { label: string; value: string; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const words = { fontSize: look.compact ? look.row : look.sub };
  return (
    <View style={[styles.row, look.compact && styles.rowTouch]} testID={testID}>
      <Text style={[styles.muted, words]}>{label}</Text>
      <Text style={[styles.ink, styles.value, words]}>{value}</Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { paddingBottom: space.x5 },
    head: { color: colors.muted, fontWeight: "600", lineHeight: 18, paddingHorizontal: space.x5, paddingBottom: space.x1 },
    row: { flexDirection: "row", alignItems: "baseline", gap: space.x3, minHeight: 36, paddingVertical: 6, paddingHorizontal: space.x5 },
    rowTouch: { minHeight: 48 },
    ink: { color: colors.text },
    muted: { color: colors.muted },
    value: { flex: 1, textAlign: "right" },
  });
