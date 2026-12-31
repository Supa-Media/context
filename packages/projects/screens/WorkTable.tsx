/**
 * The projects of one lead or area, in priority groups: a table with a column for each fact, whose heads sort inside
 * each group, or on a phone a list of rows (`WorkCard`).
 */

import { useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import {
  areasType,
  columnBox,
  nextSort,
  PickedName,
  PressRow,
  radii,
  space,
  StatusWords,
  TABLE_ROW,
  TableHead,
  Text,
  useHoverTitle,
  useThemedStyles,
  type Colors,
  type Column,
  type Sorted,
} from "@context/sdk/screens";
import { GroupHead } from "@context/sdk/folder/parts";
import { inOrder, type WorkFacts, type WorkRow } from "./logic/workFacts";
import { WorkCard } from "./WorkCard";
import { Verified, Words } from "./WorkParts";

export interface WorkGroup {
  readonly label: string;
  readonly rows: readonly WorkRow[];
}

export function WorkTable({ groups, compact }: { groups: readonly WorkGroup[]; compact: boolean }) {
  const [sorted, setSorted] = useState<Sorted | null>(null);
  const Row = compact ? WorkCard : TableRow;
  const table = (
    <View style={compact ? undefined : styles.table} testID="project-work-table">
      {compact ? null : (
        <TableHead
          plain
          columns={COLUMNS}
          inset={0}
          {...(sorted === null ? {} : { sorted })}
          onSort={(key) => setSorted(nextSort(sorted, key))}
          testID="project-work-head"
        />
      )}
      {groups.map(({ label, rows }) => (
        <View key={label} testID="project-priority">
          <View style={styles.group}>
            <GroupHead caps label={label} count={rows.length} testID="projects-focus-group" />
          </View>
          {/* A phone has no column heads, so nothing there says what the rows would be sorted by. */}
          {inOrder(rows, compact ? null : sorted).map(({ row, facts }) => (
            <Row key={facts.path} row={row} facts={facts} />
          ))}
        </View>
      ))}
    </View>
  );
  if (compact) return table;
  // Beside an open project the pane is narrower than the table: the heads and the rows then scroll sideways together.
  return (
    <ScrollView horizontal style={styles.scroll} contentContainerStyle={styles.content}>
      {table}
    </ScrollView>
  );
}

interface RowProps {
  readonly row: WorkRow;
  readonly facts: WorkFacts;
}

/** A column: its head, what its cell draws, and what a pointer over the cell reads. */
interface WorkColumn extends Column {
  readonly Cell: (props: RowProps) => ReactNode;
  readonly full?: (props: RowProps) => string | undefined;
}

const joined = (...words: readonly (string | undefined)[]) => words.filter(Boolean).join(" · ");

const COLUMNS: readonly WorkColumn[] = [
  {
    label: "Project",
    sortKey: "name",
    flex: 2.7,
    full: ({ row }) => row.name,
    Cell: ({ row }) => {
      const text = useThemedStyles(makeText);
      return (
        <PickedName on={row.picked} seed={row.item.path}>
          <Text numberOfLines={1} style={text.name}>
            {row.name}
          </Text>
        </PickedName>
      );
    },
  },
  {
    label: "Size",
    sortKey: "size",
    width: 52,
    hint: "Declared project size",
    full: ({ facts }) => facts.size,
    Cell: ({ facts }) => <Words>{facts.size ?? "—"}</Words>,
  },
  {
    label: "Verified",
    sortKey: "progress",
    width: 74,
    align: "right",
    hint: "Estimated minutes with evidence of completion divided by total estimated minutes",
    Cell: Verified,
  },
  {
    label: "Stage",
    sortKey: "stage",
    flex: 1.82,
    hint: "Current lifecycle stage",
    full: ({ row, facts }) => joined(facts.stage, row.status?.words),
    Cell: ({ row: { status }, facts: { stage } }) => {
      const known = stage === "Unavailable" ? undefined : stage;
      if (status?.tone === "blocked") return <Alarm>{known ?? "Blocked"}</Alarm>;
      return <Words line>{known ?? status?.words ?? "—"}</Words>;
    },
  },
  {
    label: "Activity",
    sortKey: "activity",
    width: 74,
    hint: "Assignee’s runner on this project. Working means progress within five minutes. Quiet means an open run without recent progress.",
    full: ({ facts }) => facts.activity,
    Cell: ({ facts: { activity } }) =>
      activity === "Working" ? (
        <StatusWords tone="track" variant="meta">
          Working
        </StatusWords>
      ) : (
        <Words line>{activity === "Unknown" ? "—" : activity}</Words>
      ),
  },
  {
    label: "Step time",
    sortKey: "time",
    width: 85,
    align: "right",
    hint: "Elapsed since marked active, including waits, versus scoped minutes. Parallel steps show the highest ratio.",
    full: ({ facts: { timing } }) => (timing ? joined(timing.step, `${timing.label} elapsed / scoped (includes waits)`) : undefined),
    Cell: ({ facts: { timing } }) => (timing?.over ? <Alarm end>Over 2×</Alarm> : <Words>{timesOver(timing?.ratio)}</Words>),
  },
  {
    label: "Assignee",
    sortKey: "assignee",
    flex: 1.8,
    full: ({ row, facts }) => joined(facts.assignee, row.position),
    Cell: ({ row, facts }) => (
      <View style={styles.person}>
        {row.face}
        <View style={styles.shrink}>
          <Words line>{facts.assignee || "—"}</Words>
        </View>
      </View>
    ),
  },
  {
    label: "Owner",
    sortKey: "owner",
    flex: 1.35,
    full: ({ facts }) => facts.owner,
    Cell: ({ facts }) => <Words line>{facts.owner || "—"}</Words>,
  },
];

function TableRow({ row, facts }: RowProps) {
  const text = useThemedStyles(makeText);
  return (
    <PressRow
      accessibilityLabel={facts.label}
      onPress={row.onPress}
      selected={row.picked}
      ariaCurrent={row.picked}
      style={styles.row}
      hoverStyle={text.hover}
      testID="projects-focus-row"
    >
      {COLUMNS.map((column) => (
        <TableCell key={column.label} column={column} row={row} facts={facts} />
      ))}
    </PressRow>
  );
}

function TableCell({ column, ...props }: RowProps & { column: WorkColumn }) {
  const cell = useRef<View>(null);
  useHoverTitle(cell, column.full?.(props) ?? null);
  return (
    <View ref={cell} style={columnBox(column)} testID={`project-cell-${column.sortKey}`}>
      <column.Cell {...props} />
    </View>
  );
}

function Alarm({ end = false, children }: { end?: boolean; children: string }) {
  return (
    <StatusWords tone="blocked" variant="meta" numberOfLines={1} {...(end ? { style: styles.end } : {})}>
      {children}
    </StatusWords>
  );
}

/** The time a step has taken, as times its estimate. */
function timesOver(ratio: number | null | undefined): string {
  if (ratio == null) return "—";
  return ratio > 0 && ratio < 0.1 ? "<0.1×" : `${Number(ratio.toFixed(1))}×`;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0 },
  content: { flexGrow: 1 },
  table: { minWidth: 800, flexGrow: 1 },
  group: { marginTop: space.x3 },
  row: { flexDirection: "row", alignItems: "center", gap: space.x4, minHeight: TABLE_ROW, paddingVertical: 0, borderRadius: radii.control },
  person: { flexDirection: "row", alignItems: "center", gap: space.x2, maxWidth: "100%" },
  shrink: { flexShrink: 1, minWidth: 0, maxWidth: "100%" },
  end: { alignSelf: "flex-end" },
});

const makeText = (colors: Colors) =>
  StyleSheet.create({
    name: { minWidth: 0, maxWidth: "100%", fontSize: areasType.value, fontWeight: "600", color: colors.text },
    hover: { backgroundColor: colors.rowSelected },
  });
