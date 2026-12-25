/**
 * Metrics as rows (the data sources boards 01, 07, 09 and 11): on a pointer
 * layout a table of name, trend, latest value and who uses it (the formula
 * is in the side panel, not the row); on a phone, name and value over one
 * quiet line. A row's press is `onOpen`.
 */

import { Pressable, StyleSheet, View } from "react-native";
import { TableHead, TableRow, type Column } from "../../../design/components/Table";
import { SketchBox } from "../../../design/components/sketch/SketchBox";
import { Text } from "../../../design/components/Text";
import { pointerType, touchType } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { useTurnedOn } from "../../../design/useEased";
import { FileGlyph } from "./Marks";
import { Spark, ValueText } from "./Parts";
import type { MetricView } from "./views";

export function MetricRows({
  metrics,
  compact,
  onOpen,
  selected = null,
  header = false,
  asFiles = false,
  phoneLine = "used",
}: {
  metrics: readonly MetricView[];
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
          <PhoneRow key={metric.path} metric={metric} onOpen={onOpen} line={phoneLine} asFiles={asFiles} />
        ))}
      </View>
    );
  }
  return (
    <View style={styles.table} role="table">
      {header ? <TableHead inset={0} columns={METRIC_COLUMNS} /> : null}
      {metrics.map((metric, index) => (
        <DesktopRow key={metric.path} metric={metric} onOpen={onOpen} selected={selected === metric.path} asFiles={asFiles} last={index === metrics.length - 1} />
      ))}
    </View>
  );
}

const METRIC_COLUMNS: readonly Column[] = [{ label: "Name" }, { label: "Latest", width: 72, align: "right" }, { label: "", width: 56 }, { label: "Used by", width: 140, align: "right" }];

function DesktopRow({ metric, onOpen, selected, asFiles, last }: { metric: MetricView; onOpen: (path: string) => void; selected: boolean; asFiles: boolean; last: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const justPicked = useTurnedOn(selected);
  const broken = metric.problem !== null && metric.parts.length === 0;
  const name = (
    <Text style={[styles.nameText, selected && styles.nameOn]} numberOfLines={1}>
      {asFiles ? metric.slug : metric.name}
    </Text>
  );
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
          {asFiles ? <FileGlyph size={16} color={colors.accent} /> : null}
          {selected ? (
            <SketchBox look="pick" color={colors.pickWash} seed={`metric:${metric.path}`} arrives={justPicked} style={styles.pick}>
              {name}
            </SketchBox>
          ) : (
            name
          )}
        </View>,
        <ValueText key="value" text={metric.shown} hidden={metric.status === "hidden"} />,
        <Spark key="trend" series={metric.series} target={metric.target} />,
        <Text key="used" style={[styles.used, broken && styles.problem]} numberOfLines={1}>
          {broken ? metric.problem : (metric.usedBy ?? "")}
        </Text>,
      ]}
    />
  );
}

function PhoneRow({ metric, onOpen, line, asFiles }: { metric: MetricView; onOpen: (path: string) => void; line: "used" | "usedAndInputs"; asFiles: boolean }) {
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
        <Spark series={metric.series} target={metric.target} compact />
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

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    table: { marginBottom: 26 },
    name: { flexDirection: "row", alignItems: "center", gap: 8, maxWidth: "100%" },
    nameText: { fontSize: pointerType.ui, lineHeight: 18, color: colors.text, flexShrink: 1 },
    nameOn: { fontWeight: "600", color: colors.pickInk },
    pick: { flexShrink: 1, marginLeft: -5, paddingHorizontal: 5 },
    used: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
    problem: { fontSize: pointerType.meta, lineHeight: 16, color: colors.critText },
    phoneList: { marginBottom: 10 },
    phoneRow: { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.line, gap: 4 },
    phoneTop: { flexDirection: "row", alignItems: "center", gap: 8 },
    phoneName: { flexGrow: 1, flexShrink: 1, fontSize: touchType.ui, lineHeight: 22, fontWeight: "600", color: colors.text },
    phoneLine: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted },
  });
