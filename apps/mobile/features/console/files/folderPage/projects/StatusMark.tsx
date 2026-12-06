/**
 * A project row's status mark on the Projects page, in the look the page is
 * drawn in (`projectsLook.circles`). Today's look is `StatusDot` (an empty
 * ring for Not started, half filled for In progress, full for Done); the
 * three options for the status circles review (Urkel, 2026-12-06, ask t_0qp4
 * in @supa) are drawn here so they can be rendered side by side from the
 * same fixture before one is picked:
 *
 * - **ring**: the circle is the percent. The ring is drawn in the status
 *   group's colour and filled as a wedge to the project's `percent:`, so a
 *   project at 90% and one at 5% no longer look the same. Done is full with
 *   a check; Stalled is a red ring and a paused word (blocked, waiting, on
 *   hold, paused) an amber one, each with the pause mark; no percent is an
 *   empty ring.
 * - **word**: no circle on a project row. The status word is the
 *   `StatusPill` the Board's columns already use, at the end of the row, and
 *   only when it is not In progress, the way health shows only when a
 *   project is not on track.
 * - **dot**: today's dot, made honest: Done carries the check, and Stalled
 *   and the paused words carry the pause mark in red or amber, so a stopped
 *   project stops looking like one in progress.
 *
 * Colour is never the only signal: the mark carries its status in words for
 * a screen reader, and a list grouped by status says the group above it.
 */

import { StyleSheet, View } from "react-native";
import { Circle, Path, Svg } from "react-native-svg";
import { Icon } from "../../../../design/components/Icon";
import { radii } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
import { StatusDot } from "../Glyphs";
import { toneColor, type StatusTone } from "../StatusPill";
import { percentOf } from "../taskProps";
import type { FolderItem } from "../model";

/** The status words that mean the work has stopped for now: In progress in the lists' grammar, but not moving. */
const PAUSED = new Set(["blocked", "waiting", "on hold", "paused"]);

export type StatusStop = "stalled" | "paused" | null;

/** Whether a status says the work has stopped: Stalled (red) or a paused word (amber). */
export function stopOf(status: string): StatusStop {
  const word = status.trim().toLowerCase();
  if (word === "stalled") return "stalled";
  return PAUSED.has(word) ? "paused" : null;
}

const SIZE = 15;
const STROKE = 1.5;
/** The wedge's radius: a 1pt gap inside the ring. */
const INNER = SIZE / 2 - STROKE - 1;

export function ProjectStatusMark({ item, tone, look }: { item: FolderItem; tone: StatusTone; look: "ring" | "dot" }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const stop = stopOf(item.status);
  const label = item.status === "" ? "No status" : item.status;
  if (stop !== null) {
    const color = stop === "stalled" ? colors.crit : colors.warn;
    return (
      <View style={[styles.mark, { borderColor: color }]} accessibilityLabel={label} testID={`status-mark-${stop}`}>
        <Icon name="pause" size={9} color={color} />
      </View>
    );
  }
  if (tone === "done") {
    return (
      <View style={[styles.mark, { borderColor: colors.ok, backgroundColor: colors.ok }]} accessibilityLabel={label} testID="status-mark-done">
        <Icon name="check" size={10} color={colors.ground} />
      </View>
    );
  }
  if (look === "dot") {
    return (
      <View accessibilityLabel={label}>
        <StatusDot tone={tone} />
      </View>
    );
  }
  const color = toneColor(colors, tone);
  const percent = percentOf(item.properties);
  return (
    <View style={styles.box} accessibilityLabel={percent === null ? label : `${label}, ${percent}%`} testID={`status-ring-${percent ?? "none"}`}>
      <Svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={(SIZE - STROKE) / 2} stroke={color} strokeWidth={STROKE} fill="none" />
        {percent === null || percent <= 0 ? null : percent >= 100 ? (
          <Circle cx={SIZE / 2} cy={SIZE / 2} r={INNER} fill={color} />
        ) : (
          <Path d={wedge(percent)} fill={color} />
        )}
      </Svg>
    </View>
  );
}

/** The filled wedge inside the ring, clockwise from twelve o'clock, to `percent`. */
export function wedge(percent: number): string {
  const c = SIZE / 2;
  const r = INNER;
  const share = Math.min(Math.max(percent, 0), 99.9) / 100;
  const angle = share * 2 * Math.PI;
  const x = c + r * Math.sin(angle);
  const y = c - r * Math.cos(angle);
  const large = share > 0.5 ? 1 : 0;
  return `M ${c} ${c} L ${c} ${c - r} A ${r} ${r} 0 ${large} 1 ${x.toFixed(2)} ${y.toFixed(2)} Z`;
}

const makeStyles = (_colors: Colors) =>
  StyleSheet.create({
    box: { width: SIZE, height: SIZE, flexShrink: 0 },
    mark: {
      width: SIZE,
      height: SIZE,
      borderRadius: radii.pill,
      borderWidth: STROKE,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      overflow: "hidden",
    },
  });
