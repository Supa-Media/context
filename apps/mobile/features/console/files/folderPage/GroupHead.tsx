import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { space } from "../../../design/tokens";
import { useColumnDrop } from "./boardDrag";

/**
 * A group's head: its label in the group's tint, its count, and what sits at
 * its end. The Board's columns and the List's groups both draw it, so a
 * group reads the same on either page. `lead` goes before the label; `onDrop`,
 * where given, makes the head a drop target for a dragged card.
 */
export function GroupHead({
  label,
  count,
  tint,
  rule,
  lead,
  end,
  onDrop,
  caps = false,
  noRule = false,
  testID,
}: {
  label: string;
  count: number;
  /** The Projects List's quiet label, "RANKED · 11" in small capitals over a hairline (the approved mock). */
  caps?: boolean;
  /** The label's colour; the head's default is the page's secondary text. */
  tint?: string;
  /** The rule under the head; defaults to `tint`. */
  rule?: string;
  /** No rule under the head at all (the redesign's Lanes: the owner's face and name stand alone). */
  noRule?: boolean;
  lead?: ReactNode;
  end?: ReactNode;
  onDrop?: (path: string) => void;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const ref = useColumnDrop({ enabled: onDrop !== undefined, onOver: () => undefined, onDrop: onDrop ?? (() => undefined) });
  return (
    <View
      ref={ref as never}
      style={[
        styles.head,
        caps && styles.headCaps,
        { borderBottomColor: rule ?? tint ?? (caps ? colors.line : colors.lineStrong) },
        noRule && styles.headNoRule,
      ]}
      testID={testID}
    >
      {lead}
      {caps ? (
        <Text variant="eyebrow" numberOfLines={1} style={styles.headLabel}>
          {`${label} · ${count}`}
        </Text>
      ) : (
        <>
          <Text variant="tree" numberOfLines={1} style={[styles.headLabel, { color: tint ?? colors.text2 }]}>
            {label}
          </Text>
          <Text variant="tree" style={styles.count}>
            {String(count)}
          </Text>
        </>
      )}
      {end === null || end === undefined ? null : <View style={styles.headEnd}>{end}</View>}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    head: { flexDirection: "row", alignItems: "center", gap: space.x2, minHeight: 32, paddingBottom: space.x2, borderBottomWidth: 2 },
    headLabel: { flexShrink: 1, fontWeight: "600" },
    headCaps: { minHeight: 28, paddingBottom: space.x1, borderBottomWidth: StyleSheet.hairlineWidth },
    headNoRule: { borderBottomWidth: 0 },
    count: { color: colors.chromeMuted },
    headEnd: { marginLeft: "auto" },
  });
