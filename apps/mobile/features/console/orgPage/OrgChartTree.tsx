import { Pressable, StyleSheet, View } from "react-native";
import { SideScroll } from "../../design/components/SideScroll";
import { StatusWords } from "../../design/components/StatusWords";
import { Text } from "../../design/components/Text";
import { useThemedStyles, type Colors } from "../../design/theme";
import { radii, space } from "../../design/tokens";
import { positionName, type Position } from "../settings/organization/projectAuthority";
import { holderOf, orgBlocks, seatLabel, type OrgBlock } from "./orgTree";
import { usePeopleNames } from "./peopleNames";

/** How far each level under a column's head steps in, as the mockup's 16. */
const STEP = space.x4;
/** A column's width on a pointer layout; the row of columns scrolls sideways past the page's edge (call 4 A). */
const COLUMN = 240;
/** The top box's width on a pointer layout. */
const TOP = 280;

/**
 * The org chart's drawing (Supa HQ mockup, Org chart tab, Dev2 2026-12-16; UI guide sections 3, 4 and 7): each top
 * position is one box, a row of columns under it holds its direct reports, and everyone under a column's head stacks
 * on a hairline spine, stepped in by depth. A box says the position's title in quiet words and who holds it; an
 * empty seat says "Vacant" with the amber pencil underline (guide section 7: status is words with a pencil mark,
 * never a pill). On a phone the same tree stands up: the top box, then each column under it.
 *
 * Every box is a press target. `onSeat` is the one hook for what pressing a seat does (the seat and bot settings
 * panel builds on it); `selected` outlines the seat in Tex blue. The drawing keeps no state of its own.
 */
export function OrgChartTree({
  positions,
  compact,
  selected = null,
  onSeat,
}: {
  positions: readonly Position[];
  compact: boolean;
  selected?: string | null;
  onSeat?: (position: Position) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const blocks = orgBlocks(positions);
  return (
    <View style={styles.blocks} testID="org-chart">
      {blocks.map((block) => (
        <Block key={block.top.id} block={block} compact={compact} selected={selected} onSeat={onSeat} />
      ))}
    </View>
  );
}

function Block({
  block,
  compact,
  selected,
  onSeat,
}: {
  block: OrgBlock;
  compact: boolean;
  selected: string | null;
  onSeat?: (position: Position) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const seat = (position: Position, size: "top" | "head" | "item", depth = 0) => (
    <SeatBox key={position.id} position={position} size={size} depth={depth} selected={selected === position.id} onSeat={onSeat} />
  );
  const columns = block.columns.map((column) => (
    <View key={column.head.id} style={compact ? styles.columnPhone : styles.column} testID={`org-column-${column.head.id}`}>
      {seat(column.head, "head")}
      {column.below.length > 0 ? (
        <View style={styles.spine}>{column.below.map(({ position, depth }) => seat(position, "item", depth - 1))}</View>
      ) : null}
    </View>
  ));
  return (
    <View style={styles.block} testID={`org-block-${block.top.id}`}>
      <View style={compact ? styles.topPhone : styles.top}>
        <View style={compact ? undefined : styles.topBox}>{seat(block.top, "top")}</View>
      </View>
      {columns.length === 0 ? null : compact ? (
        <View style={styles.columnsPhone}>{columns}</View>
      ) : (
        <SideScroll contentContainerStyle={styles.columns}>{columns}</SideScroll>
      )}
    </View>
  );
}

function SeatBox({
  position,
  size,
  depth,
  selected,
  onSeat,
}: {
  position: Position;
  size: "top" | "head" | "item";
  depth: number;
  selected: boolean;
  onSeat?: (position: Position) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const people = usePeopleNames();
  const holder = holderOf(position, people);
  return (
    <Pressable
      onPress={onSeat === undefined ? undefined : () => onSeat(position)}
      disabled={onSeat === undefined}
      accessibilityRole="button"
      accessibilityLabel={seatLabel(position, people)}
      aria-selected={selected}
      style={({ hovered }: { hovered?: boolean; pressed: boolean }) => [
        styles.seat,
        size === "item" && styles.seatItem,
        size === "item" && { marginLeft: depth * STEP },
        hovered && styles.seatHover,
        selected && styles.seatSelected,
      ]}
      testID={`org-seat-${position.id}`}
    >
      <Text variant="meta" style={styles.title} numberOfLines={1}>
        {positionName(position)}
      </Text>
      {holder !== null ? (
        <Text variant={size === "item" ? "rowSub" : "rowTitle"} numberOfLines={1}>
          {holder}
        </Text>
      ) : (
        <StatusWords tone="waiting" testID={`org-seat-${position.id}-vacant`}>
          Vacant
        </StatusWords>
      )}
    </Pressable>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    blocks: { gap: space.x8 },
    block: { gap: space.x4 },
    top: { alignItems: "center" },
    topPhone: { alignItems: "stretch" },
    topBox: { width: TOP },
    // Centred under the top seat while they fit; past the edge the row scrolls from its start.
    columns: { flexGrow: 1, flexDirection: "row", alignItems: "flex-start", justifyContent: "center", gap: space.x4 },
    columnsPhone: { gap: space.x4 },
    column: { width: COLUMN, gap: space.x2 },
    columnPhone: { gap: space.x2 },
    // The mockup's spine: a hairline down the column's left, its seats hung from it.
    spine: {
      gap: space.x1,
      marginLeft: space.x3,
      paddingLeft: space.x3,
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: colors.lineStrong,
    },
    seat: {
      minWidth: 0,
      minHeight: 44,
      gap: 2,
      paddingVertical: space.x3,
      paddingHorizontal: space.x4,
      borderRadius: radii.card,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.line,
      backgroundColor: colors.surface2,
    },
    seatItem: { paddingVertical: space.x2, paddingHorizontal: space.x3 },
    seatHover: { backgroundColor: colors.surface3 },
    seatSelected: { backgroundColor: colors.rowSelected, borderColor: colors.accent, borderWidth: 1 },
    title: { color: colors.muted },
  });
