/**
 * A project row's status mark on the Projects page: the ring fills to the
 * project's percent (Steve Jobs, 2026-12-06, picked from three options in
 * the status circles review; write-up projects/projects-page-redesign/
 * status-circles.md in @supa). It replaces `StatusDot` on the Projects
 * folder's own rows only; a project's tasks and other folders keep the dot.
 *
 * Why: the dot is half filled for anything In progress, so projects at 80%,
 * 40% and 90% looked the same, and on a phone, where the row hides the
 * percent, it was the only sign of progress and it said nothing.
 *
 * - The ring is the status group's colour (`toneColor`); inside it a wedge,
 *   clockwise from twelve o'clock, is the project's `percent:`. The Board
 *   card's bar says the same in the same colour.
 * - No `percent:` (or 0) is the ring alone, never a 0% wedge.
 * - Done is full, with a check. Stalled is a red ring and a paused word
 *   (blocked, waiting, on hold, paused) an amber one, each with the pause
 *   mark and no wedge: a stopped project never looks like a moving one.
 * - Not started is a solid ring in the secondary text colour; no status yet
 *   is a fine dotted ring in the muted ink (the line colour was near invisible in dark: A-P9, UI audit 2026-12-07), so the two read apart at 15pt.
 *
 * Colour is never the only signal: the mark is named by its status and its
 * percent (`spokenStatus`), and a list grouped by status says the group above.
 */

import { StyleSheet, View } from "react-native";
import { Circle, Path, Svg } from "react-native-svg";
import { Icon } from "../../../../design/components/Icon";
import { radii } from "../../../../design/tokens";
import { useColors, useThemedStyles, type Colors } from "../../../../design/theme";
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

/** The percent the ring fills to: none for a stopped or finished project, or one that says none or 0. */
export function ringPercent(item: Pick<FolderItem, "status" | "properties">, tone: StatusTone): number | null {
  if (tone === "done" || stopOf(item.status) !== null) return null;
  const percent = percentOf(item.properties);
  return percent === null || percent <= 0 ? null : Math.min(percent, 100);
}

/** What a screen reader hears for the mark: the status, and the percent when the ring shows one. */
export function spokenStatus(item: Pick<FolderItem, "status" | "properties">, tone: StatusTone | null): string {
  if (tone === null || item.status === "") return "No status";
  const percent = ringPercent(item, tone);
  return percent === null ? item.status : `${item.status}, ${percent}%`;
}

const SIZE = 15;
const STROKE = 1.5;
/** The wedge's radius: a 1pt gap inside the ring. */
const INNER = SIZE / 2 - STROKE - 1;

/** A project's mark; `tone` null is a project with no status yet. */
export function ProjectStatusMark({ item, tone }: { item: FolderItem; tone: StatusTone | null }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const label = spokenStatus(item, tone);
  if (tone === null) {
    return (
      <View style={styles.box} accessibilityLabel={label} testID="status-mark-unset">
        <Svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
          <Circle cx={SIZE / 2} cy={SIZE / 2} r={(SIZE - 1) / 2} stroke={colors.chromeMuted} strokeWidth={1.25} strokeDasharray="1.5 2" fill="none" />
        </Svg>
      </View>
    );
  }
  const stop = stopOf(item.status);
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
  const color = tone === "not-started" ? colors.text2 : toneColor(colors, tone);
  const percent = ringPercent(item, tone);
  return (
    <View style={styles.box} accessibilityLabel={label} testID={`status-ring-${percent ?? "none"}`}>
      <Svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <Circle cx={SIZE / 2} cy={SIZE / 2} r={(SIZE - STROKE) / 2} stroke={color} strokeWidth={STROKE} fill="none" />
        {percent === null ? null : percent >= 100 ? <Circle cx={SIZE / 2} cy={SIZE / 2} r={INNER} fill={color} /> : <Path d={wedge(percent)} fill={color} />}
      </Svg>
    </View>
  );
}

/** The filled wedge inside the ring, clockwise from twelve o'clock, to `percent` (a whole ring is drawn as a circle). */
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
