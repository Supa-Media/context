/**
 * How far along a task is, as a short bar and a fraction ("2/4"): the List
 * row's progress (the owner, 2026-09-29: "show a loading bar & fraction"
 * instead of "1 of 6 done"). The bar is a fixed width so the fractions line
 * up down a list, and the whole meter is one line that never shrinks — the
 * name beside it gives way first. Screen readers hear "2 of 4 done".
 */

import { StyleSheet, View } from "react-native";
import { Text } from "../../../design/components/Text";
import { space } from "../../../design/tokens";
import { useThemedStyles, type Colors } from "../../../design/theme";

/** The bar's width: short enough to sit beside a name, long enough to read a fifth. */
export const METER_WIDTH = 40;
/** The Projects List's bar (the approved mock, 2026-12-06): a column of its own, so it reads a tenth. */
export const METER_WIDE = 84;
/** A phone's ranked row: the mock's short bar beside the percent. */
export const METER_SHORT = 20;

/** The share done, 0 to 100, whole. */
export function progressPercent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((100 * Math.min(Math.max(done, 0), total)) / total);
}

export function ProgressMeter({
  done,
  total,
  label,
  wide = false,
  short = false,
  testID,
}: {
  done: number;
  total: number;
  /** The words after the bar in place of "2/4": a project's "33%". */
  label?: string;
  /** The Projects List's longer bar (`METER_WIDE`). */
  wide?: boolean;
  /** The Projects List's phone bar (`METER_SHORT`). */
  short?: boolean;
  testID?: string;
}) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View
      style={styles.meter}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-label={label === undefined ? `${done} of ${total} done` : `${label} done`}
      testID={testID}
    >
      <View style={[styles.track, wide && styles.trackWide, short && styles.trackShort]} testID="progress-track">
        <View style={[styles.fill, { width: `${progressPercent(done, total)}%` }]} testID="progress-fill" />
      </View>
      <Text variant="meta" numberOfLines={1} style={styles.fraction} testID="progress-fraction">
        {label ?? `${done}/${total}`}
      </Text>
    </View>
  );
}

function makeStyles(colors: Colors) {
  return StyleSheet.create({
    meter: { flexDirection: "row", alignItems: "center", gap: space.x2, flexShrink: 0, whiteSpace: "nowrap" } as never,
    track: { width: METER_WIDTH, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong, overflow: "hidden" },
    trackWide: { width: METER_WIDE },
    trackShort: { width: METER_SHORT },
    fill: { height: "100%", backgroundColor: colors.accent },
    fraction: { color: colors.chromeMuted, fontVariant: ["tabular-nums"] },
  });
}
