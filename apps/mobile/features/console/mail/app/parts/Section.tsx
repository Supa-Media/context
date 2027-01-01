/** One headed part of the details beside a chat, and a row in it: what it is on the left, what it says on the right. */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { StatusWords, statusIcon, type StatusTone } from "../../../../design/components/StatusWords";
import { Text } from "../../../../design/components/Text";
import { space } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useMailLook } from "./look";

export function Section({ head, children, testID }: { head: string; children: ReactNode; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  return (
    <View style={styles.section} testID={testID}>
      <Text role="heading" aria-level={3} style={[styles.head, { fontSize: look.row }]}>{head}</Text>
      {children}
    </View>
  );
}

/** `tone` draws its icon before the value, for a fact that waits on something. */
export function Fact({ label, value, tone, testID }: { label: string; value: string; tone?: StatusTone; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  const look = useMailLook();
  const words = { fontSize: look.compact ? look.row : look.sub };
  return (
    <View style={[styles.row, look.compact && styles.rowTouch]} testID={testID}>
      <Text style={[styles.muted, words]}>{label}</Text>
      {tone === undefined || statusIcon(tone) === null ? (
        <Text style={[styles.ink, styles.value, words]}>{value}</Text>
      ) : (
        <View style={styles.toned}>
          <StatusWords tone={tone} style={styles.end} textStyle={[styles.ink, words]}>{value}</StatusWords>
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    section: { paddingBottom: space.x5 },
    head: { color: colors.text, fontWeight: "600", lineHeight: 20, paddingHorizontal: space.x5, paddingBottom: space.x1 },
    row: { flexDirection: "row", alignItems: "center", gap: space.x3, minHeight: 36, paddingVertical: 6, paddingHorizontal: space.x5 },
    rowTouch: { minHeight: 48 },
    ink: { color: colors.text },
    muted: { color: colors.muted },
    value: { flex: 1, textAlign: "right" },
    toned: { flex: 1 },
    end: { alignSelf: "flex-end" },
  });
