import { callKindOf } from "@context/meetings/scheduled";

import type { CalendarEvent, MeetingSource } from "./protocol";
import type { StartInput } from "./controller/types";

/**
 * What "Join and take notes" records for one meeting from the calendar
 * (docs/decisions/meetings/joining-from-the-calendar.md): the meeting is named
 * after the event, its guests come from the invite so speakers can be named,
 * and its source says which call it was.
 */
export function joinStartInput(meeting: CalendarEvent): Pick<StartInput, "title" | "attendees" | "source"> {
  const source: MeetingSource =
    meeting.conferenceUrl === undefined
      ? { kind: "in-person", calendarEventId: meeting.id }
      : { kind: callKindOf(meeting.conferenceUrl), url: meeting.conferenceUrl, calendarEventId: meeting.id };
  return {
    title: meeting.title,
    // The person themself is added by the controller from their own name.
    attendees: meeting.attendees.filter((attendee) => attendee.self !== true),
    source,
  };
}
