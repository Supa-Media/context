import { StyleSheet, View, useWindowDimensions } from "react-native";

import { densityFor } from "../../app/frame";
import { Button } from "../../design/components/Button";
import { ListRow } from "../../design/components/ListRow";
import { space } from "../../design/tokens";
import { callName, startsWhen } from "../join";
import type { CalendarEvent } from "../protocol";

/** Of today's, before "N more today": the next one and what follows it. */
export const TODAY_SHOWN = 3;

/**
 * One meeting on today's calendar, with the press that joins it and starts the
 * notes (board w1, 2026-10-27).
 *
 * The shared list row. The meeting next up has the one solid button; a press
 * on any other row does the same, so one thing on the list reads as "now". A
 * meeting with no call link records the room, so its button says Take notes.
 */
export function ScheduledRow({
  meeting,
  now,
  next,
  onJoin,
  locale,
}: {
  meeting: CalendarEvent;
  now: number;
  /** The meeting next up: drawn with the button. */
  next: boolean;
  onJoin: ((meeting: CalendarEvent) => void) | null;
  locale?: string;
}) {
  const call = callName(meeting.conferenceUrl);
  const people = meeting.attendees.length;
  const when = startsWhen(meeting, now, locale);
  const detail = [`${when.charAt(0).toUpperCase()}${when.slice(1)}`, call ?? "", people > 1 ? `${people} people` : ""].filter((part) => part !== "").join(" · ");
  const label = meeting.conferenceUrl === undefined ? "Take notes" : "Join and take notes";
  const phone = densityFor(useWindowDimensions().width) === "compact";
  const row = <ListRow title={meeting.title} sub={detail} fresh={next} oneLine={!next} {...(next || onJoin === null ? {} : { onPress: () => onJoin(meeting), label: `${label}: ${meeting.title}` })} testID={`scheduled-${meeting.id}`} />;
  if (!next || onJoin === null) return row;
  return (
    <View style={styles.next}>
      {row}
      <Button kind="primary" size={phone ? "lg" : "sm"} style={phone ? styles.wide : styles.short} label={label} onPress={() => onJoin(meeting)} accessibilityLabel={`${label}: ${meeting.title}`} testID={`scheduled-join-${meeting.id}`} />
    </View>
  );
}

// A list's rows reach 12 past their words, so the button starts where the words do.
const styles = StyleSheet.create({ next: { paddingBottom: space.x3 }, wide: { alignSelf: "stretch", marginHorizontal: 12 }, short: { marginLeft: 12 } });
