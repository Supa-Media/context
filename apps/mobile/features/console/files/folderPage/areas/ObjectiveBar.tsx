/**
 * The objective's progress bar under the Areas chart's top box (Dev2,
 * 2026-11-29, the objective-led chart: "the objective number with the loading
 * status"): filled by how far a goal to reach has been climbed, in the
 * verdict's colour, grey with no verdict. A limit has no bar (`progressOf`).
 * It reads the top box's own metric only; nothing is summed from the areas.
 */

import { StyleSheet, View } from "react-native";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import type { Headline } from "../../data/headline";
import { progressOf } from "../../data/verdict";

export function ObjectiveBar({ headline, target, now = Date.now() }: { headline: Headline; target: string | null; now?: number }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const quiet = headline.status === "hidden" || headline.status === "loading";
  const share = quiet ? null : progressOf(headline.value, target, now);
  if (share === null) return null;
  const fill = headline.verdict === null ? colors.muted : headline.verdict.good ? colors.ok : colors.warn;
  return (
    <View
      style={styles.track}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      accessibilityLabel={`${Math.round(share * 100)}% of the way to ${headline.goal.replace(/^of /, "")}`}
      testID="area-objective-bar"
    >
      <View style={[styles.fill, { width: `${share * 100}%`, backgroundColor: fill }]} />
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    track: { height: 4, borderRadius: 2, backgroundColor: colors.line, overflow: "hidden", alignSelf: "stretch", marginTop: 2 },
    fill: { height: 4, borderRadius: 2 },
  });
