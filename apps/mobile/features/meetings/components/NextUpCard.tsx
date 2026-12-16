import { useSyncExternalStore } from "react";
import { StyleSheet, View } from "react-native";

import { Button } from "../../design/components/Button";
import { Text } from "../../design/components/Text";
import { TextLink } from "../../design/components/TextLink";
import { radii, space } from "../../design/tokens";
import { useColors, useThemedStyles, type Colors, type Shadows } from "../../design/theme";
import { callName, startsWhen } from "../join";
import type { CalendarEvent } from "../protocol";
import { useMeetingCard } from "../scheduled";
import { useMeetingsSnapshot, useTick } from "../useMeetings";

/**
 * The next meeting, as a small card at the rail's calendar icon: owner's pick
 * option A (Sayo, Dec 9 2026). It replaced the pill that sat beside the
 * console's `+`, which Dev2 found too loud beside the corner it shared.
 *
 * The card points at the calendar button on the right rail (`AsideStrip`),
 * which stays lit while the card shows, and covers nothing: it sits just left
 * of the rail, vertically level with the button, with an arrow on its right
 * edge. It names a meeting from two minutes before it starts until ten minutes
 * after it starts, and only while it has not ended (`meetingForCard`). It is
 * never up while a meeting is recording, because the running one is in the
 * right panel and the title bar already, and never after Not now for that one
 * meeting. `AsideStrip` also keeps it down while the panel shows the Meetings
 * tab, whose Today list already has Join.
 *
 * Join and take notes is an outline button, Not now a quiet link. Both are
 * the shared components, so the card is drawn in the palette's own tokens.
 *
 * Not now is held in memory for this page load only: the meeting is over
 * within the hour, and a reload that brings it back is a second chance rather
 * than a lost choice.
 */
export function NextUpCard({ meeting, onJoin }: { meeting: CalendarEvent; onJoin: (meeting: CalendarEvent) => void }) {
  const styles = useThemedStyles(makeStyles);
  const colors = useColors();
  const when = startsWhen(meeting, Date.now());
  const detail = [startLine(when), callName(meeting.conferenceUrl) ?? "No call link"].join(" · ");
  const label = meeting.conferenceUrl === undefined ? "Take notes" : "Join and take notes";

  return (
    <View style={styles.card} testID="next-up">
      <View style={styles.arrow} aria-hidden />
      <Text variant="rowSub" numberOfLines={1} style={{ color: colors.muted }}>
        {detail}
      </Text>
      <Text variant="rowTitle" numberOfLines={2}>
        {meeting.title}
      </Text>
      <View style={styles.actions}>
        <Button
          kind="quiet"
          size="sm"
          label={label}
          onPress={() => onJoin(meeting)}
          accessibilityLabel={`${label}: ${meeting.title}`}
          testID="next-up-join"
        />
        <TextLink
          tone="quiet"
          label="Not now"
          onPress={() => dismiss(meeting.id)}
          accessibilityLabel={`Not now: ${meeting.title}`}
          testID="next-up-dismiss"
        />
      </View>
    </View>
  );
}

/** "Starting now", "Starts in 2 min", or the clock time when the minutes round to none. */
function startLine(when: string): string {
  if (when === "now") return "Starting now";
  return when.startsWith("in ") ? `Starts ${when}` : `Starts at ${when}`;
}

/**
 * The meeting the card names now, or null: `meetingForCard` over the meetings
 * not yet dismissed, and nothing while a meeting is recording. Ticks every 30
 * seconds, so the card comes and goes on the minute. `AsideStrip` reads it to
 * light the calendar icon and to draw the card.
 */
export function useNextUpCard(): CalendarEvent | null {
  const snapshot = useMeetingsSnapshot();
  const tick = useTick(true, 30_000);
  const now = tick === 0 ? Date.now() : tick;
  const dismissed = useSyncExternalStore(subscribe, getDismissed, getDismissed);
  const meeting = useMeetingCard(now, dismissed);
  if (meeting === null || snapshot.live !== null) return null;
  return meeting;
}

let dismissedIds: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getDismissed(): ReadonlySet<string> {
  return dismissedIds;
}

function dismiss(id: string): void {
  dismissedIds = new Set([...dismissedIds, id]);
  for (const listener of listeners) listener();
}

/** Forget every Not now. For tests. */
export function resetNextUpDismissals(): void {
  dismissedIds = new Set();
  for (const listener of listeners) listener();
}

const makeStyles = (colors: Colors, shadows: Shadows) =>
  StyleSheet.create({
    // Right edge 12px left of the calendar button's left edge: the rail's button is 36 wide, so `right: 48` from its box.
    card: {
      position: "absolute",
      top: 0,
      right: 48,
      width: 240,
      zIndex: 10,
      gap: space.x2,
      paddingVertical: space.x3,
      paddingHorizontal: space.x3,
      borderRadius: radii.control,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.lineStrong,
      backgroundColor: colors.surface2,
      boxShadow: shadows.floating,
    },
    // A 10x10 square turned 45 degrees, its top and right hairlines the arrow's edges, centred on the card's right edge and level with the button's centre (18).
    arrow: {
      position: "absolute",
      top: 13,
      right: -5,
      width: 10,
      height: 10,
      backgroundColor: colors.surface2,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderRightWidth: StyleSheet.hairlineWidth,
      borderColor: colors.lineStrong,
      transform: [{ rotate: "45deg" }],
    },
    // 28 tall, the outline button's own height: the quiet link keeps its 44pt press box, centred on the line and overhanging it, so it lines up with the button and adds no height to the card.
    actions: { flexDirection: "row", alignItems: "center", height: 28, gap: space.x3 },
  });
