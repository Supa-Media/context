import { getDesktopBridge, type UpcomingMeetingView } from "@context/desktop-bridge";

import type { CalendarEvent } from "./protocol";

/**
 * How long before a meeting the Mac app asks, until Settings › Meetings
 * chooses otherwise: a minute (board j3, 2026-10-27).
 */
export const DEFAULT_ASK_BEFORE_MS = 60 * 1000;

/** One meeting as the menu bar takes it: the person themself is not a guest. */
export function upcomingView(meeting: CalendarEvent): UpcomingMeetingView {
  return {
    id: meeting.id,
    title: meeting.title,
    startsAt: meeting.startsAt,
    endsAt: meeting.endsAt,
    conferenceUrl: meeting.conferenceUrl ?? null,
    attendees: meeting.attendees
      .filter((attendee) => attendee.self !== true && typeof attendee.email === "string")
      .map((attendee) => ({ name: attendee.name, email: attendee.email as string })),
  };
}

/**
 * Hand today's meetings to the Mac app's menu bar, when this page is in one
 * that can take them (bridge version 9). Silent everywhere else: a browser, a
 * phone, an older Mac app. The shell keeps them in memory and checks every
 * link again; nothing it is handed starts a recording.
 */
let askBefore: number | null = DEFAULT_ASK_BEFORE_MS;
let lastMeetings: readonly CalendarEvent[] = [];
/** Meetings' switch in the person's own workspace, or `undefined` while this page hasn't read it. */
let meetingsOff: boolean | undefined;

/**
 * Settings › Meetings' "Ask on the Mac": how long before a meeting, or `null`
 * for don't ask. Hands the menu bar the day again with the new choice.
 */
export function setShellAskBefore(ms: number | null): void {
  if (ms === askBefore) return;
  askBefore = ms;
  tellShellUpcoming(lastMeetings);
}

/** Whether this page is in an app that has a menu bar to tell. */
export const shellTakesMeetingsOff = (): boolean => getDesktopBridge()?.calendar !== undefined;

/**
 * The Mac app's menu bar records without this page, so it is told when Meetings is off, and keeps it until told again.
 * Signing out tells it nothing: whoever signs in next does.
 */
export function setShellMeetingsOff(off: boolean): void {
  if (off === meetingsOff) return;
  meetingsOff = off;
  tellShellUpcoming(lastMeetings);
}

export function tellShellUpcoming(meetings: readonly CalendarEvent[]): void {
  lastMeetings = meetings;
  const askBeforeMs = askBefore;
  const calendar = getDesktopBridge()?.calendar;
  if (calendar === undefined) return;
  try {
    calendar.setUpcoming({ meetings: meetings.map(upcomingView), askBeforeMs, ...(meetingsOff === undefined ? {} : { meetingsOff }) });
  } catch {
    // The menu bar is a convenience; the console's own Join still works.
  }
}
