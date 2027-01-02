/**
 * A metric as the org chart's box draws it (`packages/organization/screens/page/OrgSeatAreas.tsx`):
 * its name with the time it covers, then the value with the goal in words, coloured by the verdict. The verdict's own
 * words are on the hover tip and in what a screen reader hears.
 */

import { useRef } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { Text } from "../../../../design/components/Text";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { areasType, pointerType } from "../../../../design/tokens";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import type { Headline } from "../../data/headline";
import { periodBeside } from "./headline";

function valueInk(colors: Colors, headline: Headline): string {
  if (headline.status === "hidden" || headline.status === "loading" || headline.proposed) return colors.muted;
  return headline.state === "met" ? colors.okText : headline.state === "missed" ? colors.warnText : colors.text;
}

/** The words a hover tip says about a metric: its verdict, name, time range, sources, target and date. */
export function metricTip(headline: Headline): string {
  return `${headline.proposed ? "Proposed target, not agreed yet: " : headline.verdict === null ? "" : `${headline.verdict.words}: `}${headline.label}${headline.period === "" ? "" : ` (${headline.period})`}${headline.source === "" ? "" : ` · ${headline.source}`}${headline.target === "" ? "" : `, target ${headline.target}`}${headline.date === "" ? "" : `, ${headline.date}`}`;
}

/** What a screen reader says of a box's metric: the verdict in words, which the box shows only in colour (its hover tip is `metricTip`). */
export function metricWords(headline: Headline): string {
  const value = headline.value === null ? "No readings yet" : `${headline.value} ${headline.goal}`.trim();
  return `${headline.label}: ${value}${headline.verdict === null ? "" : `, ${headline.verdict.words}`}${headline.date === "" ? "" : `, ${headline.date}`}`;
}

/**
 * `small`: a compact box's size, for a sub-area or an area's second metric. `wholeName`:
 * the name wraps instead of ending in "…", on the org chart, where a deep box is narrow and the cut would take the time
 * the metric covers with it.
 */
export function ChartMetric({ headline, small = false, wholeName = false, style }: { headline: Headline; small?: boolean; wholeName?: boolean; style?: StyleProp<ViewStyle> }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const ref = useRef<View>(null);
  useHoverTitle(ref, metricTip(headline));
  // "New actives · this week": the time it covers, unless the name says it.
  const period = periodBeside(headline);
  return (
    <View ref={ref} style={[small ? styles.metricSmall : styles.metric, style]} testID="area-metric" accessibilityLabel={metricWords(headline)}>
      <Text variant="treeMeta" style={styles.name} {...(wholeName ? {} : { numberOfLines: 1 })} testID="area-metric-name">
        {headline.label}
        {period === "" ? null : <Text variant="treeMeta" style={styles.name} testID="area-metric-period">{wholeName ? `\u00a0·\u00a0${period}` : ` · ${period}`}</Text>}
      </Text>
      {headline.value === null ? (
        <View style={[styles.valueLine, styles.wraps]}>
          <Text variant="tree" style={[styles.noReadings, small ? null : styles.noReadingsBig]} numberOfLines={1} testID="area-metric-value">
            No readings yet
          </Text>
          {headline.goal === "" ? null : (
            <Text variant="treeMeta" style={[styles.target, styles.keep]} numberOfLines={1}>
              {headline.goal}
            </Text>
          )}
        </View>
      ) : (
        <View style={styles.valueLine}>
          <Text variant="tree" style={[small ? styles.value : styles.bigValue, { color: valueInk(colors, headline) }]} numberOfLines={1} testID="area-metric-value">
            {headline.value}
          </Text>
          <Text variant="treeMeta" style={styles.target} numberOfLines={1} testID="area-metric-target">
            {headline.goal}
          </Text>
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    metric: { gap: 3, minWidth: 0 },
    metricSmall: { gap: 1, minWidth: 0 },
    name: { fontSize: pointerType.meta, lineHeight: 16, color: colors.muted, minWidth: 0 },
    valueLine: { flexDirection: "row", alignItems: "baseline", gap: 6, minWidth: 0 },
    value: { fontSize: pointerType.ui, lineHeight: 18, fontWeight: "600", flexShrink: 0 },
    bigValue: { fontSize: areasType.value + 4, lineHeight: areasType.value + 10, fontWeight: "700", flexShrink: 0 },
    target: { fontSize: pointerType.meta, lineHeight: 18, color: colors.muted, flexShrink: 1, minWidth: 0 },
    noReadings: { fontSize: pointerType.ui, lineHeight: 18, color: colors.muted, flexShrink: 0 },
    noReadingsBig: { lineHeight: areasType.value + 10 },
    wraps: { flexWrap: "wrap" },
    keep: { flexShrink: 0 },
  });
