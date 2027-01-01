import { StyleSheet, View } from "react-native";
import { Button } from "../../../../design/components/Button";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { leading, pointerType, space, tracking } from "../../../../design/tokens";
import type { OrgArea, OrgMetric } from "../model";
import { useOrg } from "../orgUi";
import { hasNumber, targetSaid } from "../readingWords";
import { AskForPlan, useAskable } from "./AskForPlan";
import { HistoryChart } from "./HistoryChart";
import { StandingWords } from "./panelParts";
import { lastReadSaid, nowSaid } from "./panelWords";

/** One metric in full: its number and how that stands, its target, how it got here, and what can be done about it. */
export function MetricNow({ area, metric }: { area: OrgArea; metric: OrgMetric }) {
  const ui = useOrg();
  const styles = useThemedStyles(makeStyles);
  const reading = ui.reading(metric);
  const to = useAskable(area, metric, reading);
  const last = lastReadSaid(reading);
  return (
    <View>
      <View style={styles.now}>
        <Text style={hasNumber(reading) ? styles.big : styles.none} testID="org-panel-number">{nowSaid(reading)}</Text>
        <StandingWords metric={metric} reading={reading} />
      </View>
      <Text variant="paneSub" style={styles.quiet} testID="org-panel-target">
        {`Target: ${targetSaid(metric)}${metric.proposed ? ", proposed" : ""}${last === "" ? "" : `. ${last}`}`}
      </Text>
      <HistoryChart metric={metric} reading={reading} />
      {to === null && !ui.canEdit ? null : (
        <View style={styles.acts}>
          {to === null ? null : <AskForPlan key={metric.id} metric={metric} reading={reading} to={to} />}
          {ui.canEdit ? <Button kind="quiet" size={ui.compact ? "lg" : "md"} label="Change the number" onPress={() => ui.openPanel({ kind: "setup", id: metric.id }, true)} testID="org-setup-open" /> : null}
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    now: { flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", gap: space.x3, marginTop: space.x1 },
    big: { fontSize: pointerType.noteTitle, lineHeight: leading(pointerType.noteTitle, 1.2), fontWeight: "600", letterSpacing: tracking(pointerType.noteTitle, -0.02), color: colors.text, fontVariant: ["tabular-nums"] },
    none: { fontSize: pointerType.body, lineHeight: leading(pointerType.body, 1.9), color: colors.muted },
    quiet: { color: colors.muted },
    acts: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: space.x2, marginTop: space.x4 },
  });
