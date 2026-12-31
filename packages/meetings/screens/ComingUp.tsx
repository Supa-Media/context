/** Today's meetings on the person's own calendars, each with the press that joins it and starts the notes. */
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Button, GroupHeading, ListGroup, ListRow, space, TextLink } from "@context/sdk/screens";
import type { CalendarEvent } from "../src/protocol.js";
import { callNameOf, nextMeeting } from "../src/scheduled.js";
import { startWords } from "./logic/words";
import { useNow } from "./useMeetingsApp";

/** Of today's, before "N more today": the next one and what follows it. */
export const TODAY_SHOWN = 3;

export interface ComingUpProps {
  /** What the calendars hold today, in any order. */
  readonly today: readonly CalendarEvent[];
  readonly onJoin: (meeting: CalendarEvent) => void;
  /** A thumb's sizes, and the button across the page. */
  readonly touch: boolean;
  /** The name of what follows on the page, drawn only where there is something before it. */
  readonly then?: string;
}

/** Those still to come, soonest first. */
export const stillToCome = (today: readonly CalendarEvent[], now: number): CalendarEvent[] =>
  today.filter((each) => Date.parse(each.endsAt) > now).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

export function ComingUp({ today, onJoin, touch, then }: ComingUpProps) {
  const now = useNow(30_000);
  const [all, setAll] = useState(false);
  const coming = stillToCome(today, now);
  if (coming.length === 0) return null;
  // The one row with a button of its own, however far off it is.
  const next = nextMeeting(coming, now, Number.POSITIVE_INFINITY);
  return (
    <>
      <View style={styles.section}>
        <ListGroup title="Coming up">
          {coming.slice(0, all ? undefined : TODAY_SHOWN).map((meeting) => (
            <Scheduled key={meeting.id} meeting={meeting} when={startWords(meeting, now)} next={meeting.id === next?.id} onJoin={onJoin} touch={touch} />
          ))}
        </ListGroup>
        {all || coming.length <= TODAY_SHOWN ? null : <TextLink label={`${coming.length - TODAY_SHOWN} more today`} onPress={() => setAll(true)} testID="meetings-today-more" />}
      </View>
      {then === undefined ? null : <GroupHeading>{then}</GroupHeading>}
    </>
  );
}

export function Scheduled({ meeting, when, next, onJoin, touch }: { meeting: CalendarEvent; when: string; /** The one with a button of its own. */ next: boolean; onJoin: (meeting: CalendarEvent) => void; touch: boolean }) {
  const call = meeting.conferenceUrl;
  const facts = [when, call === undefined ? "" : callNameOf(call), meeting.attendees.length > 1 ? `${meeting.attendees.length} people` : ""].filter(Boolean).join(" · ");
  const label = call === undefined ? "Take notes" : "Join and take notes";
  const press = { onPress: () => onJoin(meeting), name: `${label}: ${meeting.title}` };
  const row = <ListRow title={meeting.title} sub={facts} fresh={next} oneLine={!next} {...(next ? {} : { onPress: press.onPress, label: press.name })} testID={`scheduled-${meeting.id}`} />;
  if (!next) return row;
  return (
    <View style={styles.next}>
      {row}
      <Button kind="primary" size={touch ? "lg" : "sm"} style={touch ? styles.across : styles.short} label={label} onPress={press.onPress} accessibilityLabel={press.name} testID={`scheduled-join-${meeting.id}`} />
    </View>
  );
}

// A list's rows reach 12 past their words, so the button starts where the words do.
const styles = StyleSheet.create({
  section: { gap: 10 },
  next: { paddingBottom: space.x3 },
  across: { alignSelf: "stretch", marginHorizontal: 12 },
  short: { marginLeft: 12 },
});
