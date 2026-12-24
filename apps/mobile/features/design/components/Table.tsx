/**
 * The kit Table: a header row in the eyebrow voice and hairline-ruled body
 * rows, for a table on a pointer. The head and every row take one `Column`
 * list, so they line up; a column with a `sortKey` can sort.
 *
 * It began as the staff console's own table (`features/admin/AdminTable`) and
 * moved here unchanged, so a screen that draws a table draws this one (UI
 * standardization, SUPA-337). A phone shows the same data as two-line rows
 * (`ListRow` in the staff console).
 */

import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { space } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { Text } from "./Text";

export interface Column {
  label: string;
  /** Flex weight; a fixed `width` wins where given. */
  flex?: number;
  width?: number;
  align?: "left" | "right";
  /** What the header means, as a tooltip on web and to a screen reader. */
  hint?: string;
  /** Present on a column the table can be sorted by; handed back to `onSort`. */
  sortKey?: string;
}

export type SortDirection = "asc" | "desc";

/**
 * The header row of a table, in the eyebrow voice. Given `onSort`, a column
 * with a `sortKey` is a button, and the one the table is sorted by carries an
 * arrow.
 */
export function TableHead({
  columns,
  sorted,
  onSort,
  sortTestID = "table-sort",
}: {
  columns: readonly Column[];
  sorted?: { key: string; dir: SortDirection };
  onSort?: (key: string) => void;
  /** Each sort button's testID: this, a dash, and the column's `sortKey`. */
  sortTestID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.tr, styles.th]}>
      {columns.map((column) => {
        const active = sorted !== undefined && column.sortKey === sorted.key;
        const arrow = active ? (sorted.dir === "desc" ? " ↓" : " ↑") : "";
        const label = (
          <Text
            variant="eyebrow"
            numberOfLines={1}
            style={[alignText(column), active && styles.sortedLabel]}
            accessibilityLabel={column.hint ? `${column.label}. ${column.hint}` : undefined}
            // RN-Web forwards `title` to the DOM node: the cheapest honest tooltip.
            {...(Platform.OS === "web" && column.hint ? ({ title: column.hint } as object) : null)}
          >
            {column.label}
            {arrow}
          </Text>
        );
        const sortKey = column.sortKey;
        return (
          <View key={column.label} style={cellBox(column)}>
            {onSort && sortKey ? (
              <Pressable
                role="button"
                accessibilityLabel={`Sort by ${column.label}`}
                aria-sort={active ? (sorted.dir === "desc" ? "descending" : "ascending") : undefined}
                onPress={() => onSort(sortKey)}
                testID={`${sortTestID}-${sortKey}`}
              >
                {label}
              </Pressable>
            ) : (
              label
            )}
          </View>
        );
      })}
    </View>
  );
}

/** One body row; `cells` line up with the head's `columns`. */
export function TableRow({
  columns,
  cells,
  last = false,
  testID,
}: {
  columns: readonly Column[];
  cells: readonly ReactNode[];
  last?: boolean;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.tr, !last && styles.ruled]} testID={testID}>
      {cells.map((cell, index) => (
        <View key={columns[index]?.label ?? index} style={[cellBox(columns[index]), styles.td]}>
          {cell}
        </View>
      ))}
    </View>
  );
}

function cellBox(column: Column | undefined): ViewStyle {
  const align = column?.align === "right" ? "flex-end" : "flex-start";
  return column?.width !== undefined
    ? { width: column.width, flexShrink: 0, alignItems: align }
    : // Clipped, so a child that does not bound its own width still ends at its column.
      { flex: column?.flex ?? 1, minWidth: 0, overflow: "hidden", alignItems: align };
}

function alignText(column: Column) {
  return column.align === "right" ? { textAlign: "right" as const } : null;
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    tr: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x3,
      paddingHorizontal: space.x5,
    },
    th: { paddingVertical: space.x2, borderBottomWidth: 1, borderBottomColor: colors.line },
    sortedLabel: { color: colors.text },
    td: { paddingVertical: 11, justifyContent: "center" },
    ruled: { borderBottomWidth: 1, borderBottomColor: colors.line },
  });
