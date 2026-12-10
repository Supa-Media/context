/**
 * A metric's side panel on the Data page (desktop): its name and path, the
 * values that say what it is (latest, period, the sources it reads, who uses
 * it), and its formula as written in the note's front matter, in mono. The
 * row carries no formula; this is where a reader checks one. Pressing the
 * panel's Expand opens the note itself (`onOpen`).
 */

import { useConsoleNav } from "../../ConsoleNavContext";
import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { fonts, pointerType, radii, space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";
import { PanelHead } from "../folderPage/panel/PanelHead";
import { Row, Value } from "../folderPage/panel/PanelRow";
import { SectionHead } from "./Parts";
import type { MetricView } from "./views";

export function MetricPanel({ metric, onOpen, onClose }: { metric: MetricView; onOpen: (path: string) => void; onClose: () => void }) {
  const styles = useThemedStyles(makeStyles);
  const nav = useConsoleNav();
  return (
    <View testID="metric-panel">
      <PanelHead where={metric.name} parent={null} onShow={onOpen} onExpand={() => onOpen(metric.path)} onNewTab={nav === null ? null : () => nav.follow(metric.path, "background")} onClose={onClose} />
      <Text style={styles.name} role="heading" aria-level={3}>
        {metric.name}
      </Text>
      <Text style={styles.path} numberOfLines={1}>
        {metric.path}
      </Text>
      <View style={styles.rows}>
        <Row label="Latest" testID="metric-panel-latest">
          <Text style={styles.value}>{metric.shown}</Text>
        </Row>
        {metric.period === "" ? null : (
          <Row label="Period" testID="metric-panel-period">
            <Value editable={false} onOpen={() => {}} label="Period" testID="metric-panel-period-value">
              <Text style={styles.value}>{metric.period}</Text>
            </Value>
          </Row>
        )}
        {metric.inputs === "" ? null : (
          <Row label="Reads" testID="metric-panel-reads">
            <Value editable={false} onOpen={() => {}} label="Reads" testID="metric-panel-reads-value">
              <Text style={styles.value}>{metric.inputs}</Text>
            </Value>
          </Row>
        )}
        {metric.usedBy === null ? null : (
          <Row label="Used by" testID="metric-panel-used">
            <Value editable={false} onOpen={() => {}} label="Used by" testID="metric-panel-used-value">
              <Text style={styles.value}>{metric.usedBy}</Text>
            </Value>
          </Row>
        )}
      </View>
      <SectionHead title="Formula" />
      <View style={styles.formulaBox}>
        <Text style={styles.formula} selectable>
          {metric.formula}
        </Text>
      </View>
      {metric.problem === null ? null : (
        <Text style={styles.problem}>{metric.problem}</Text>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    name: { fontSize: pointerType.h3, lineHeight: 24, fontWeight: "600", color: colors.text, marginTop: space.x4 },
    path: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted, marginTop: space.x1, marginBottom: space.x4 },
    rows: { marginBottom: space.x2 },
    value: { fontSize: pointerType.ui, lineHeight: 20, color: colors.text, fontVariant: ["tabular-nums"] },
    formulaBox: {
      borderWidth: 1,
      borderColor: colors.line,
      borderRadius: radii.sm,
      backgroundColor: colors.surface2,
      paddingVertical: space.x2,
      paddingHorizontal: 10,
    },
    formula: { fontFamily: fonts.mono, fontSize: pointerType.meta, lineHeight: 18, color: colors.text2 },
    problem: { fontSize: pointerType.meta, lineHeight: 16, color: colors.critText, marginTop: space.x2 },
  });
