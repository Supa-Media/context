/**
 * How many projects there are and where, as the first thing on a projects
 * page with the redesign on (`projectsLook.ts`; Seyi, 2026-12-04: "I can
 * barely even see the number of projects we are working"). One tile for all
 * active projects, then one per Board column in its group's tint, then
 * Backlog. The same strip heads the List and the Board, so the count never
 * depends on which view is open. Finished projects are not active, so they
 * are counted in their own tile and left out of the total.
 */

import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { radii, space } from "../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../design/theme";
import { boardLayout, type BoardParked } from "./boardLayout";
import { StatusDot } from "./Glyphs";
import type { StatusBand } from "./statuses";
import { toneColor } from "./StatusPill";

export function ProjectCounts({ bands, parked, compact }: { bands: readonly StatusBand[]; parked: BoardParked | null; compact: boolean }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const { columns, backlog } = boardLayout(bands);
  const active = columns.filter((column) => column.tone !== "done").reduce((sum, column) => sum + column.group.items.length, 0);
  const parkedCount = (backlog?.items.length ?? 0) + (parked?.items.length ?? 0);
  const hasBacklog = backlog !== null || parked !== null;
  if (compact) {
    // On a phone, one line that wraps: five tiles at a fifth of the width each could not hold "In progress".
    const parts: { value: number; label: string; color: string }[] = [
      { value: active, label: "active", color: colors.text },
      ...columns.map(({ group, tone }) => ({ value: group.items.length, label: group.label.toLowerCase(), color: tone === "not-started" ? colors.text : toneColor(colors, tone) })),
      ...(hasBacklog ? [{ value: parkedCount, label: "backlog", color: colors.muted }] : []),
    ];
    return (
      <Text variant="body" style={styles.line} aria-label="Projects by status" testID="project-counts">
        {parts.map((part, at) => (
          <Text key={part.label} variant="body">
            {at === 0 ? "" : "  ·  "}
            <Text variant="body" style={[styles.lineValue, { color: part.color }]}>
              {String(part.value)}
            </Text>
            {` ${part.label}`}
          </Text>
        ))}
      </Text>
    );
  }
  return (
    <View style={[styles.strip, compact && styles.stripCompact]} role="list" aria-label="Projects by status" testID="project-counts">
      <View style={[styles.tile, compact && styles.tileCompact, styles.total]} role="listitem" aria-label={`${active} active projects`}>
        <Text variant="statValue" style={styles.totalValue}>
          {String(active)}
        </Text>
        <Text variant="statLabel">{compact ? "active" : "active projects"}</Text>
      </View>
      {columns.map(({ group, tone }) => (
        <View key={group.value.toLowerCase()} style={[styles.tile, compact && styles.tileCompact]} role="listitem" aria-label={`${group.items.length} ${group.label}`}>
          <Text variant="statValue" style={{ color: tone === "not-started" ? colors.text : toneColor(colors, tone) }}>
            {String(group.items.length)}
          </Text>
          <View style={styles.label}>
            {compact ? null : <StatusDot tone={tone} />}
            <Text variant="statLabel">{group.label}</Text>
          </View>
        </View>
      ))}
      {!hasBacklog ? null : (
        <View style={[styles.tile, compact && styles.tileCompact]} role="listitem" aria-label={`${parkedCount} in Backlog`}>
          <Text variant="statValue" style={styles.parked}>
            {String(parkedCount)}
          </Text>
          <Text variant="statLabel">Backlog</Text>
        </View>
      )}
    </View>
  );
}

const makeStyles = (colors: Colors) =>
  StyleSheet.create({
    strip: { flexDirection: "row", flexWrap: "wrap", gap: space.x3, marginBottom: space.x4 },
    stripCompact: { gap: space.x2 },
    tile: {
      minWidth: 112,
      flexGrow: 1,
      flexBasis: 0,
      paddingVertical: space.x2,
      paddingHorizontal: space.x3,
      borderRadius: radii.card,
      borderWidth: 1,
      borderColor: colors.line,
      backgroundColor: colors.chipFill,
    },
    // On a phone the five tiles share one row: no floor on their width, less padding, no dot.
    tileCompact: { minWidth: 0, paddingHorizontal: space.x2 },
    total: { borderColor: colors.lineStrong },
    totalValue: { color: colors.text },
    parked: { color: colors.muted },
    line: { marginBottom: space.x4, color: colors.text2 },
    lineValue: { fontWeight: "700", fontVariant: ["tabular-nums"] },
    label: { flexDirection: "row", alignItems: "center", gap: space.x1 },
  });
