import { NextMeetingCard } from "../../console/plugins/bundledEverywhere";
import { meetingsApp } from "../meetingsApp";
import type { CalendarEvent } from "../protocol";
import { useScheduledMeetings } from "../scheduled";

/** Context's part of the next meeting's card: what the calendars hold. The rail says when it is hidden, and lights its key while it is up. */
export function NextUp({ hidden, onJoin, onUp }: { hidden: boolean; onJoin: (meeting: CalendarEvent) => void; onUp: (up: boolean) => void }) {
  const { meetings } = useScheduledMeetings();
  return <NextMeetingCard app={meetingsApp} today={meetings} hidden={hidden} onJoin={onJoin} onUp={onUp} />;
}
