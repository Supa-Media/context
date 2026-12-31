/**
 * An area's one metric as the Areas List draws it (the owner's approved mock, 2026-12-10): one line of
 * meta words under the area's name, `Weekly deploys · 412, aim 100+`. The latest value is plain ink; the
 * words are muted. Nothing on this line carries the verdict's colour: a status is drawn by `StatusWords`
 * beside the row (`areaStatus.ts`). The verdict's words, the trend, the time range and the sources live in
 * the hover tip and the area's side panel. With no metric at all the line says "No metric yet".
 */

import { useRef } from "react";
import { StyleSheet, View } from "react-native";
import { Text } from "../../../../design/components/Text";
import { useThemedStyles, type Colors } from "../../../../design/theme";
import { useHoverTitle } from "../../../../design/useHoverTitle";
import type { Headline } from "../../data/headline";

/** The words a hover tip says about a metric: its verdict, name, time range, sources, target and date. */
export function metricTip(headline: Headline): string {
  return `${headline.proposed ? "Proposed target, not agreed yet: " : headline.verdict === null ? "" : `${headline.verdict.words}: `}${headline.label}${headline.period === "" ? "" : ` (${headline.period})`}${headline.source === "" ? "" : ` · ${headline.source}`}${headline.target === "" ? "" : `, target ${headline.target}`}${headline.date === "" ? "" : `, ${headline.date}`}`;
}

/** The metric line under an area's name: `Label · value, goal`; `No metric yet` when the area names none. */
export function MetricWords({ headline }: { headline: Headline | null }) {
  const styles = useThemedStyles(makeStyles);
  const ref = useRef<View>(null);
  useHoverTitle(ref, headline === null ? null : metricTip(headline));
  if (headline === null) {
    return (
      <Text variant="meta" style={styles.words} numberOfLines={1} testID="area-metric-none">
        No metric yet
      </Text>
    );
  }
  const value = headline.value;
  const goal = headline.goal;
  return (
    <View ref={ref} style={styles.metric} testID="area-metric">
      <Text variant="meta" style={styles.words} numberOfLines={1}>
        {headline.label}
        {value === null ? null : (
          <>
            {" · "}
            <Text variant="meta" style={styles.value} testID="area-row-value">
              {value}
            </Text>
          </>
        )}
        {goal === "" ? null : value === null ? ` · ${goal}` : `, ${goal}`}
      </Text>
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    metric: { minWidth: 0 },
    words: { color: colors.muted, minWidth: 0 },
    // Plain ink: the number is never coloured by its verdict (the owner's mock, 2026-12-10).
    value: { color: colors.text, fontWeight: "500" },
  });
