/**
 * A strip of figures with a line under each: a label, the figure, and an
 * optional short line. Moved here unchanged from the AI tab's kit
 * (`admin/AiKit.tsx`), where the job page's head draws it, so the Projects
 * page counts its projects with the same strip rather than a look of its own
 * (Dev2, 2026-12-04: no one-off components). The caller says whether the
 * page is compact; a compact strip wraps two to a row.
 */

import { StyleSheet, View } from "react-native";
import { radii, space } from "../tokens";
import { useThemedStyles, type Colors } from "../theme";
import { Text } from "./Text";

export interface Stat {
  label: string;
  value: string;
  sub?: string;
  tone?: "ok" | "warn" | "crit" | "neutral";
}

export function StatStrip({ stats, compact, testID }: { stats: readonly Stat[]; compact: boolean; testID?: string }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.strip, compact && styles.stripCompact]} testID={testID}>
      {stats.map((stat, index) => (
        <View key={stat.label} style={[styles.stat, compact && styles.statCompact, index > 0 && !compact && styles.statRule]}>
          <Text variant="eyebrow" numberOfLines={1}>{stat.label}</Text>
          <Text variant="statValue" numberOfLines={1} style={stat.tone ? styles[stat.tone] : null}>{stat.value}</Text>
          {stat.sub ? <Text variant="meta" numberOfLines={2}>{stat.sub}</Text> : null}
        </View>
      ))}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    strip: { flexDirection: "row", borderWidth: 1, borderColor: colors.line, borderRadius: radii.card, backgroundColor: colors.surface },
    stripCompact: { flexWrap: "wrap" },
    stat: { flex: 1, minWidth: 0, gap: space.x1, paddingVertical: space.x3, paddingHorizontal: space.x4 },
    statCompact: { flexBasis: "50%", flexGrow: 0 },
    statRule: { borderLeftWidth: 1, borderLeftColor: colors.line },
    ok: { color: colors.okText },
    warn: { color: colors.warnText },
    crit: { color: colors.critText },
    neutral: {},
  });
