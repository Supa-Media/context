import { useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { ListRow, RowFact } from "../../../../design/components/ListRow";
import { PickedName } from "../../../../design/components/PickedName";
import { PressRow } from "../../../../design/components/PressRow";
import { TableHead, columnBox, nextSort, TABLE_ROW, type Column, type Sorted } from "../../../../design/components/Table";
import { Text } from "../../../../design/components/Text";
import { StatusWords, type StatusTone } from "../../../../design/components/StatusWords";
import { space, pointerType } from "../../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import type { FolderItem } from "../model";
import { assigneeOf } from "../taskProps";

export interface WorkRow {
  activity?: string;
  timing?: ReturnType<typeof import("./projectActivity").stepTime>;
  item: FolderItem;
  name: string;
  position?: string;
  face?: ReactNode;
  status: { tone: StatusTone; words: string } | null;
  picked: boolean;
  onPress: () => void;
}
const columns: readonly Column[] = [
  { label: "Project", sortKey: "name", flex: 1.72 },
  { label: "Size", sortKey: "size", width: 52, hint: "Declared project size" },
  {
    label: "Verified",
    sortKey: "progress",
    width: 106,
    align: "right",
    hint: "Estimated minutes with evidence of completion divided by total estimated minutes",
  },
  { label: "Stage", hint: "Current lifecycle stage", sortKey: "stage", flex: 1.82 },
  {
    label: "Activity",
    sortKey: "activity",
    width: 82,
    hint: "Assignee’s runner on this project. Working means progress within five minutes. Quiet means an open run without recent progress.",
  },
  {
    label: "Step time",
    sortKey: "time",
    width: 108,
    align: "right",
    hint: "Elapsed since marked active, including waits, versus scoped minutes. Parallel steps show the highest ratio.",
  },
  { label: "Assignee", sortKey: "assignee", flex: 1.8 },
  { label: "Owner", sortKey: "owner", flex: 1.1 },
];

function summary({ item, name, position, status, activity = "Unknown", timing }: WorkRow) {
  const { properties: p, projectWork: work } = item;
  const estimate = String(p.size || p.estimate || "").trim();
  const size = /^(?:\d+\s*[x×]\s*)?(?:XS|S|M|L|XL|XXL)\b/i.exec(estimate)?.[0]?.toUpperCase();
  const d = work?.diagnosis;
  const measured =
    d && d.percent !== null && d.remaining !== null && d.total ? { part: d.total - d.remaining, total: d.total, percent: d.percent } : null;
  const percent = measured ? (measured.percent === 0 && measured.part > 0 ? "<1" : measured.percent) + "%" : null;
  const progress = measured ? percent + " verified · " + measured.part + " of " + measured.total + " estimated min" : "Progress unavailable";
  const stage = work?.stage || (/^(done|finished|closed|completed)$/i.test(item.status) ? "Finished" : "Unavailable");
  const assignee = assigneeOf(p);
  const assigned = assignee ? "Assignee " + assignee : "Not assigned";
  const owner = String(p.owner ?? "").trim();
  const label = [
    name,
    status?.words,
    "Stage · " + stage,
    "Activity " + activity,
    timing ? "Elapsed versus scope " + timing.step + " " + timing.label + (timing.over ? " over twice estimate" : "") : "",
    (size ? "Size " + size : "Size unset") + " · " + progress,
    position ? assigned + " · " + position : assigned,
    "Owner " + (owner || "unset"),
  ]
    .filter(Boolean)
    .join(", ");
  return { activity, timing, size, measured, percent, stage, assignee, owner, label };
}

type Cell = ReturnType<typeof summary>;
const sizes = ["XS", "S", "M", "L", "XL", "XXL"];
function sortValue(row: WorkRow, s: Cell, key: string) {
  switch (key) {
    case "activity":
      return s.activity === "Unknown" ? null : s.activity;
    case "time":
      return s.timing?.ratio ?? null;
    case "progress":
      return s.measured ? s.measured.part / s.measured.total : null;
    case "size":
      return s.size
        ? sizes.includes(s.size)
          ? sizes.indexOf(s.size)
          : sizes.length * (1 + parseInt(s.size, 10)) + sizes.indexOf(s.size.replace(/^\d+\s*[X×]\s*/, ""))
        : null;
    case "stage":
      return s.stage === "Unavailable" ? null : s.stage;
    case "assignee":
      return s.assignee ?? null;
    case "owner":
      return s.owner || null;
    default:
      return row.name;
  }
}

/** Sort inside this priority only. Unknown values stay last in both directions. */
export function ProjectWorkTable({ rows, wide }: { rows: readonly WorkRow[]; wide: boolean }) {
  const [sorted, sort] = useState<Sorted | null>(null);
  const entries = rows.map((row) => ({ row, s: summary(row) }));
  if (wide && sorted)
    entries.sort((a, b) => {
      const left = sortValue(a.row, a.s, sorted.key),
        right = sortValue(b.row, b.s, sorted.key);
      if (left === null || right === null) return Number(left === null) - Number(right === null);
      const delta =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" });
      return sorted.dir === "asc" ? delta : -delta;
    });
  const table = (
    <View testID="project-work-table" style={wide ? tableStyle.columns : undefined}>
      {wide && (
        <TableHead
          plain
          columns={columns}
          inset={0}
          {...(sorted ? { sorted } : {})}
          onSort={(key) => sort(nextSort(sorted, key))}
          testID="project-work-head"
        />
      )}
      {entries.map(({ row, s }) => (
        <ProjectWorkRow key={row.item.path} row={row} s={s} wide={wide} />
      ))}
    </View>
  );
  // The normal desktop page is capped at 800. A narrower split pane
  // scrolls the header and rows together instead of switching to cards.
  return wide ? (
    <ScrollView horizontal style={tableStyle.scroll} contentContainerStyle={tableStyle.content}>
      {table}
    </ScrollView>
  ) : table;
}

const tableStyle = StyleSheet.create({
  scroll: { flexGrow: 0 },
  content: { flexGrow: 1 },
  columns: { minWidth: 800, flexGrow: 1 },
});

function ProjectWorkRow({ row, s, wide }: { row: WorkRow; s: Cell; wide: boolean }) {
  const st = useThemedStyles(styles);
  const { name, face, position, status, onPress, picked } = row;
  const minutes = s.measured ? s.measured.part + " / " + s.measured.total + " min" : null;
  const stage = (
    <View style={st.words}>
      {s.stage !== "Unavailable" || !status ? <Text style={st.cell}>{s.stage}</Text> : null}
      {status && (
        <StatusWords tone={status.tone} variant="meta">
          {status.words}
        </StatusWords>
      )}
    </View>
  );
  const activity =
    s.activity === "Working" ? (
      <StatusWords tone="track" variant="meta">
        Working
      </StatusWords>
    ) : (
      <Text style={st.cell}>{s.activity}</Text>
    );
  const time = (
    <View style={st.number}>
      {s.timing?.over && (
        <StatusWords tone="blocked" variant="meta">
          Over 2×
        </StatusWords>
      )}
      <Text style={st.cell}>{s.timing?.label ?? (s.stage === "Finished" ? "—" : "Unknown")}</Text>
      {s.timing?.step ? <RowFact wrap>{s.timing.step}</RowFact> : null}
    </View>
  );
  const assignment = (
    <View style={st.person}>
      {face}
      <View style={st.words}>
        <Text style={st.cell}>{s.assignee || "Not assigned"}</Text>
        {position && <RowFact wrap>{position}</RowFact>}
      </View>
    </View>
  );
  const verified = (
    <View style={st.number}>
      <Text style={st.value}>{s.percent ?? "Unknown"}</Text>
      {minutes && <RowFact wrap>{minutes}</RowFact>}
    </View>
  );
  if (!wide)
    return (
      <ListRow
        title={name}
        picked={picked}
        onPress={onPress}
        label={s.label}
        testID="projects-focus-row"
        sub={
          <View style={st.phone}>
            <View style={st.pair}>
              <View style={st.half}>
                <RowFact>Lifecycle stage</RowFact>
                {stage}
              </View>
              <View style={st.small}>
                <RowFact>Size</RowFact>
                <Text style={st.cell}>{s.size ?? "Unset"}</Text>
              </View>
              <View style={st.number}>
                <RowFact>Verified</RowFact>
                {verified}
              </View>
            </View>
            <View style={st.pair}>
              <View style={st.half}>
                <RowFact>Activity</RowFact>
                {activity}
              </View>
              <View style={st.number}>
                <RowFact>Step time</RowFact>
                {time}
              </View>
            </View>
            <View style={st.pair}>
              <View style={st.half}>
                <RowFact>Assignee</RowFact>
                {assignment}
              </View>
              <View style={st.half}>
                <RowFact>Owner</RowFact>
                <Text style={st.cell}>{s.owner || "Unset"}</Text>
              </View>
            </View>
          </View>
        }
      />
    );
  const cells = [
    <PickedName on={picked} seed={row.item.path}>
      <Text style={st.title}>{name}</Text>
    </PickedName>,
    <Text style={st.cell}>{s.size ?? "Unset"}</Text>,
    verified,
    stage,
    activity,
    time,
    assignment,
    <Text style={st.cell}>{s.owner || "Unset"}</Text>,
  ];
  return (
    <PressRow
      accessibilityLabel={s.label}
      onPress={onPress}
      selected={picked}
      ariaCurrent={picked}
      style={st.row}
      hoverStyle={st.hover}
      testID="projects-focus-row"
    >
      {columns.map((column, i) => (
        <View key={column.label} style={columnBox(column)} testID={"project-cell-" + column.sortKey}>
          {cells[i]}
        </View>
      ))}
    </PressRow>
  );
}

const styles = (c: Colors) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: space.x4,
      minHeight: TABLE_ROW,
      paddingVertical: space.x2,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderColor: c.line,
    },
    title: { minWidth: 0, maxWidth: "100%", fontSize: pointerType.ui, color: c.text },
    hover: { backgroundColor: c.chipFill },
    cell: { minWidth: 0, maxWidth: "100%", fontSize: pointerType.ui, color: c.text2, flexShrink: 1 },
    value: { fontSize: pointerType.ui, color: c.text, fontVariant: ["tabular-nums"], fontWeight: "600" },
    words: { flexShrink: 1, minWidth: 0, maxWidth: "100%" },
    number: { alignItems: "flex-end", width: 106 },
    person: { flexDirection: "row", alignItems: "center", gap: space.x2, maxWidth: "100%" },
    phone: { gap: space.x2, paddingTop: space.x1 },
    pair: { flexDirection: "row", gap: space.x3, alignItems: "flex-start" },
    half: { flex: 1, minWidth: 0 },
    small: { width: 46 },
  });
