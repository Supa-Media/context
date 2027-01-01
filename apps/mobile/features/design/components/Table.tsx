import { useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from "react-native";
import { pointerType, space } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { useHoverTitle } from "../useHoverTitle";
import { FocusRing } from "./FocusRing";
import { Icon } from "./Icon";
import { Text } from "./Text";

/**
 * The one table (the approved mock, Dev, 2026-12-24): quiet column names that
 * sort when pressed, rows are 44 tall with a hairline between them, the name in ink
 * and everything after it muted, numbers on the right. No box round it, no
 * stripes, no capitals. On a phone the same rows are a `ListRow` list.
 */
export interface Column {
  label: string;
  /** Flex weight; a fixed `width` wins where given. */
  flex?: number;
  width?: number;
  align?: "left" | "right";
  /** What the header means, as a tooltip on web and to a screen reader. Without it the tooltip is the whole name. */
  hint?: string;
  /** Present on a column the table can be sorted by; handed back to `onSort`. */
  sortKey?: string;
}

export type SortDirection = "asc" | "desc";
export interface Sorted {
  key: string;
  dir: SortDirection;
}

/** Room at the table's sides: a table is drawn edge to edge in a flush panel unless told 0, for one straight on a page. */
interface Inset {
  inset?: number;
}

/** The column names. Given `onSort`, a column with a `sortKey` is a button, and the one in force carries the arrow. */
export function TableHead({ columns, sorted, onSort, inset = space.x5, testID, sortTestID = "table-sort", plain = false }: { columns: readonly Column[]; sorted?: Sorted; onSort?: (key: string) => void; testID?: string; sortTestID?: string; /** Over rows that are each one button, not cells: names to sort by, and no table to a screen reader. */ plain?: boolean } & Inset) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View {...(plain ? {} : { role: "row" as const })} style={[styles.row, styles.head, { paddingHorizontal: inset }]} testID={testID}>
      {columns.map((column, index) => (
        <View key={column.label || index} {...(plain ? {} : { role: "columnheader" as const, ...ariaSort(column, sorted) })} style={columnBox(column)}>
          <HeadCell column={column} sorted={sorted} onSort={onSort} sortTestID={sortTestID} />
        </View>
      ))}
    </View>
  );
}

function HeadCell({ column, sorted, onSort, sortTestID }: { column: Column; sorted?: Sorted; onSort?: (key: string) => void; sortTestID: string }) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const sortKey = column.sortKey;
  const active = sortKey !== undefined && sorted?.key === sortKey;
  const box = useRef<View>(null);
  useHoverTitle(box, column.hint ?? (column.label || null));
  const words = (
    <View ref={box} style={styles.headBox}>
      <Text
        numberOfLines={1}
        style={[styles.headWords, (active || hovered) && styles.ink]}
        accessibilityLabel={column.hint ? `${column.label}. ${column.hint}` : undefined}
      >
        {column.label}
      </Text>
    </View>
  );
  if (onSort === undefined || sortKey === undefined) return words;
  return (
    <Pressable
      role="button"
      accessibilityLabel={`Sort by ${column.label}`}
      onPress={() => onSort(sortKey)}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      hitSlop={{ top: 8, bottom: 8 }}
      style={[styles.sort, column.align === "right" && styles.sortRight]}
      testID={`${sortTestID}-${sortKey}`}
    >
      {words}
      {active || hovered || focused ? (
        <View style={[active && sorted?.dir === "desc" && styles.down, !active && styles.offered]}>
          <Icon name="arrowUp" size={12} />
        </View>
      ) : null}
      <FocusRing visible={focused} radius={4} />
    </Pressable>
  );
}

const ariaSort = (column: Column, sorted: Sorted | undefined) =>
  column.sortKey !== undefined && sorted?.key === column.sortKey ? ({ "aria-sort": sorted.dir === "desc" ? "descending" : "ascending" } as object) : {};

/** The next sort when a column's name is pressed: the other way round if it is the one in force. */
export function nextSort(sorted: Sorted | null, key: string, first: SortDirection = "asc"): Sorted {
  return sorted?.key === key ? { key, dir: sorted.dir === "asc" ? "desc" : "asc" } : { key, dir: first };
}

/**
 * One row; `cells` line up with the head's `columns`. A plain string is drawn as the column wants it.
 *
 * A row that opens in place (`expanded`) holds a button laid over its first cell, which is what Tab reaches, Enter
 * and Space press, and a screen reader calls a button that is open or not; it carries the `label` and the `testID`.
 * The button is empty and the pointer goes through it, because a browser selects no text inside a button: every
 * cell's words can be dragged over, and a click anywhere on the row opens it. Only that finished click, never the
 * press that may start a selection, gives the button focus, so Space then presses it and does not scroll.
 */
export function TableRow({ columns, cells, last = false, onPress, label, expanded, inset = space.x5, testID }: { columns: readonly Column[]; cells: readonly ReactNode[]; last?: boolean; onPress?: () => void; label?: string; /** A row that opens in place: whether it is open, for a screen reader. */ expanded?: boolean; testID?: string } & Inset) {
  const styles = useThemedStyles(makeStyles);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const button = useRef<View>(null);
  const pressRow = () => {
    if (Platform.OS === "web") (button.current as unknown as HTMLElement | null)?.focus({ preventScroll: true });
    onPress?.();
  };
  const shape = [styles.row, styles.body, { paddingHorizontal: inset }, !last && styles.ruled];
  const focus = { onFocus: () => setFocused(true), onBlur: () => setFocused(false) };
  const opener =
    onPress === undefined || expanded === undefined ? null : (
      <Pressable ref={button} role="button" accessibilityLabel={label} aria-expanded={expanded} onPress={onPress} {...focus} style={styles.opener} testID={testID} />
    );
  const drawn = cells.map((cell, index) => {
    const column = columns[index];
    const shown =
      typeof cell === "string" ? (
        <Text numberOfLines={1} style={[styles.cell, index === 0 && styles.ink, column?.align === "right" && styles.number]}>
          {cell}
        </Text>
      ) : (
        cell
      );
    return (
      <View key={column?.label || index} role="cell" style={columnBox(column)}>
        {shown}
        {index === 0 ? opener : null}
      </View>
    );
  });
  if (onPress === undefined) {
    return (
      <View role="row" style={shape} testID={testID}>
        {drawn}
      </View>
    );
  }
  return (
    <Pressable
      role="row"
      {...(expanded === undefined ? { accessibilityLabel: label, testID, ...focus } : { accessible: false, tabIndex: -1 as const })}
      onPress={expanded === undefined ? onPress : pressRow}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={[shape, hovered && styles.hover]}
    >
      {drawn}
      <FocusRing visible={focused} radius={4} />
    </Pressable>
  );
}

/** A column's box, for a cell drawn outside `TableRow`. */
export function columnBox(column: Column | undefined): ViewStyle {
  const align = column?.align === "right" ? "flex-end" : "flex-start";
  return column?.width !== undefined
    ? { width: column.width, flexShrink: 0, alignItems: align }
    : // Clipped, so a child that does not bound its own width still ends at its column.
      { flex: column?.flex ?? 1, minWidth: 0, overflow: "hidden", alignItems: align };
}

/** A table row's height. */
export const TABLE_ROW = 44;

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: space.x4 },
    head: { minHeight: 32, paddingBottom: space.x1, borderBottomWidth: 1, borderBottomColor: colors.lineStrong },
    headBox: { minWidth: 0, flexShrink: 1, maxWidth: "100%" },
    headWords: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    sort: { flexDirection: "row", alignItems: "center", gap: space.x1, maxWidth: "100%", outlineStyle: "none" } as never,
    down: { transform: [{ rotate: "180deg" }] },
    // Pointed at or focused, a name shows it can sort before it is pressed.
    offered: { opacity: 0.45 },
    sortRight: { flexDirection: "row-reverse" },
    body: { minHeight: TABLE_ROW, paddingVertical: space.x2, outlineStyle: "none" } as never,
    opener: { ...StyleSheet.absoluteFillObject, pointerEvents: "none", outlineStyle: "none" } as never,
    ruled: { borderBottomWidth: 1, borderBottomColor: colors.line },
    hover: { backgroundColor: colors.chipFill },
    cell: { fontSize: pointerType.ui, lineHeight: 18, color: colors.muted },
    ink: { color: colors.text },
    number: { fontVariant: ["tabular-nums"], textAlign: "right" },
  });
