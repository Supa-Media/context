/**
 * The staff console's list rows.
 *
 * A two-line row on a phone, for the roster, the clients, the providers and
 * the events: hairline-ruled rows edge to edge in a flush `Panel`. The table on
 * a pointer is the kit Table (`../design/components/Table`) since SUPA-337.
 */

import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { Text, leading, space, useThemedStyles, type Colors } from "../design";
import { pointerType } from "../design/tokens";
import { useCompact } from "./AdminKit";

/**
 * A two-line row for a phone, and for short lists at any width: a title, a
 * sub-line, and something on the right.
 */
export function ListRow({
  title,
  sub,
  extra,
  trailing,
  below,
  first = false,
  testID,
}: {
  title: ReactNode;
  sub?: ReactNode;
  extra?: ReactNode;
  trailing?: ReactNode;
  /** Full width under the title and the trailing figure — a sparkline. */
  below?: ReactNode;
  first?: boolean;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  const compact = useCompact();
  return (
    <View
      style={[
        styles.listRow,
        compact && styles.listRowCompact,
        below ? styles.wrap : null,
        !first && styles.ruledTop,
      ]}
      testID={testID}
    >
      <View style={styles.listMain}>
        {typeof title === "string" ? (
          <Text variant="rowTitle" style={compact ? styles.listTitleCompact : null}>
            {title}
          </Text>
        ) : (
          title
        )}
        {sub ? (
          typeof sub === "string" ? (
            <Text variant="meta" style={compact ? styles.listSubCompact : null}>
              {sub}
            </Text>
          ) : (
            sub
          )
        ) : null}
        {extra}
      </View>
      {trailing}
      {below ? <View style={styles.below}>{below}</View> : null}
    </View>
  );
}

/** A figure on the right of a list row. */
export function RowValue({ children }: { children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  return <Text style={styles.rowValue}>{children}</Text>;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    listRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      paddingVertical: space.x3,
      paddingHorizontal: space.x5,
    },
    listRowCompact: { paddingHorizontal: space.x4 },
    below: { flexBasis: "100%", marginTop: -space.x1 },
    ruledTop: { borderTopWidth: 1, borderTopColor: colors.line },
    wrap: { flexWrap: "wrap", rowGap: space.x2 },
    listMain: { flex: 1, minWidth: 0, gap: 2 },
    listTitleCompact: { fontSize: pointerType.lede, lineHeight: leading(pointerType.lede, 1.4) },
    listSubCompact: { fontSize: pointerType.ui },
    rowValue: {
      fontSize: pointerType.lede,
      fontWeight: "600",
      color: colors.text,
      fontVariant: ["tabular-nums"],
    },
  });
