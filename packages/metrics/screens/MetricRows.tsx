/**
 * Metrics as rows (the data sources boards 01, 07, 09 and 11): on a pointer
 * layout a table of name, trend, latest value and who uses it (the formula
 * is in the side panel, not the row); on a phone, name and value over one
 * quiet line. A row's press is `onOpen`.
 */

import type { ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { PickedName, pointerType, TableHead, TableRow, Text, touchType, useThemedStyles, type Colors, type Column } from "@context/sdk/screens";

export interface MetricRow {
  readonly path: string;
  readonly name: string;
  readonly slug: string;
  readonly shown: string;
  readonly status: string;
  readonly problem: string | null;
  readonly parts: readonly unknown[];
  readonly usedBy: string | null;
  readonly inputs: string;
}

export interface RowDrawing<M extends MetricRow> {
  trend: (metric: M, compact: boolean) => ReactNode;
  fileMark: () => ReactNode;
}

export function MetricRows<M extends MetricRow>({
  draw,
  metrics,
  compact,
  onOpen,
  selected = null,
  header = false,
  asFiles = false,
  phoneLine = "used",
}: {
  draw: RowDrawing<M>;
  metrics: readonly M[];
  compact: boolean;
  onOpen: (path: string) => void;
  /** The row whose panel is open: drawn with the selected fill. */
  selected?: string | null;
  /** The Data page's column names over the rows. */
  header?: boolean;
  /** The metrics folder's page: each row named by its note's file name, with the note's glyph. */
  asFiles?: boolean;
  /** A phone's quiet line: who uses it, or who uses it and what it reads (the Data page). */
  phoneLine?: "used" | "usedAndInputs";
}) {
  const styles = useThemedStyles(makeStyles);
  if (compact) {
    return (
      <View style={styles.phoneList}>
        {metrics.map((metric) => (
          <PhoneRow key={metric.path} metric={metric} draw={draw} onOpen={onOpen} line={phoneLine} asFiles={asFiles} />
        ))}
      </View>
    );
  }
  return (
    <View style={styles.table} role="table">
      {header ? <TableHead inset={0} columns={METRIC_COLUMNS} /> : null}
      {metrics.map((metric, index) => (
        <DesktopRow key={metric.path} metric={metric} draw={draw} onOpen={onOpen} selected={selected === metric.path} asFiles={asFiles} last={index === metrics.length - 1} />
      ))}
    </View>
  );
}

const METRIC_COLUMNS: readonly Column[] = [{ label: "Name" }, { label: "Latest", width: 72, align: "right" }, { label: "", width: 56 }, { label: "Used by", width: 140, align: "right" }];

interface RowProps<M extends MetricRow> {
  metric: M;
  draw: RowDrawing<M>;
  onOpen: (path: string) => void;
  asFiles: boolean;
}

function DesktopRow<M extends MetricRow>({ metric, draw, onOpen, selected, asFiles, last }: RowProps<M> & { selected: boolean; last: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const broken = metric.problem !== null && metric.parts.length === 0;
  return (
    <TableRow
      inset={0}
      columns={METRIC_COLUMNS}
      last={last}
      label={`${metric.name}, ${metric.shown}`}
      onPress={() => onOpen(metric.path)}
      testID="metric-row"
      cells={[
        <View key="name" style={styles.name}>
          {asFiles ? draw.fileMark() : null}
          <PickedName on={selected} seed={`metric:${metric.path}`}>
            <Text style={[styles.nameText, selected && styles.nameOn]} numberOfLines={1}>
              {asFiles ? metric.slug : metric.name}
            </Text>
          </PickedName>
        </View>,
        <ValueText key="value" text={metric.shown} hidden={metric.status === "hidden"} />,
        <View key="trend">{draw.trend(metric, false)}</View>,
        <Text key="used" style={[styles.used, broken && styles.problem]} numberOfLines={1}>
          {broken ? metric.problem : (metric.usedBy ?? "")}
        </Text>,
      ]}
    />
  );
}

function PhoneRow<M extends MetricRow>({ metric, draw, onOpen, line, asFiles }: RowProps<M> & { line: "used" | "usedAndInputs" }) {
  const styles = useThemedStyles(makeStyles);
  const used = metric.usedBy === null ? null : `Used by ${metric.usedBy}`;
  const words =
    metric.problem !== null && metric.parts.length === 0
      ? metric.problem
      : line === "used"
        ? (used ?? "")
        : [used, metric.inputs].filter((part) => part !== null && part !== "").join(" · ");
  return (
    <Pressable role="button" accessibilityLabel={`${metric.name}, ${metric.shown}`} onPress={() => onOpen(metric.path)} style={styles.phoneRow} testID="metric-row">
      <View style={styles.phoneTop}>
        <Text style={styles.phoneName} numberOfLines={1}>
          {asFiles ? metric.slug : metric.name}
        </Text>
        {draw.trend(metric, true)}
        <ValueText text={metric.shown} compact hidden={metric.status === "hidden"} />
      </View>
      {words === "" ? null : (
        <Text style={[styles.phoneLine, metric.problem !== null && metric.parts.length === 0 && styles.problem]} numberOfLines={1}>
          {words}
        </Text>
      )}
    </Pressable>
  );
}

/** A latest value in plain ink, tabular; muted when hidden. Numbers are never coloured. */
function ValueText({ text, compact = false, hidden = false }: { text: string; compact?: boolean; hidden?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <Text numberOfLines={1} style={[styles.value, compact && styles.valueCompact, hidden && styles.hiddenValue]}>
      {text}
    </Text>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    table: { marginBottom: 26 },
    name: { flexDirection: "row", alignItems: "center", gap: 8, maxWidth: "100%" },
    nameText: { fontSize: pointerType.ui, lineHeight: 18, color: colors.text, flexShrink: 1 },
    nameOn: { fontWeight: "600", color: colors.pickInk },
    value: { fontSize: pointerType.ui, lineHeight: 18, fontWeight: "600", color: colors.text, flexShrink: 0, fontVariant: ["tabular-nums"] },
    valueCompact: { fontSize: touchType.ui, lineHeight: 20 },
    hiddenValue: { color: colors.muted, fontWeight: "500" },
    used: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    problem: { fontSize: pointerType.meta, lineHeight: 16, color: colors.critText },
    phoneList: { marginBottom: 10 },
    phoneRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line, gap: 4 },
    phoneTop: { flexDirection: "row", alignItems: "center", gap: 8 },
    phoneName: { flexGrow: 1, flexShrink: 1, fontSize: touchType.ui, lineHeight: 22, fontWeight: "600", color: colors.text },
    phoneLine: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
  });
