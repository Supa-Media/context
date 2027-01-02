import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { useConvex } from "convex/react";
import { api } from "@context/convex/_generated/api";

import type { CalendarEvent } from "./protocol";
import { showOnHomeWidget } from "./homeWidget/show";
import { tellShellUpcoming } from "./shellCalendar";

/**
 * The meetings on the person's own calendars today, for "Join and take notes"
 * (docs/decisions/meetings/joining-from-the-calendar.md).
 *
 * One store, filled by one source mounted beside `useMeetingsSetup` in the app
 * gate, and read by every surface that offers Join: the Meetings tab, the
 * Meetings panel's Today list, the meetings list. A store rather than a hook per
 * surface so three surfaces are one read of Google, not three, and so a
 * surface needs no Convex client to render (the demo console and the render
 * tests have none).
 *
 * Read live from Google on every refresh. The iPhone widget receives only
 * the upcoming titles and times it needs for today.
 */

export interface ScheduledMeetings {
  /** `idle` before the first answer, `ready` after one, `none` with no calendar connected. */
  status: "idle" | "ready" | "none";
  /** Today's meetings, soonest first. */
  meetings: readonly CalendarEvent[];
  /** Calendars whose sign-in Google stopped honouring, by address. */
  reconnect: readonly string[];
  /** Addresses Google did not answer for on the last read; their meetings are kept from before. */
  unanswered?: readonly string[];
  /** The last read failed for every calendar, so what is shown may be a little old. */
  unavailable?: boolean;
}

/** A meeting as the server answers it: `account` names the calendar it came from. */
type AccountedEvent = CalendarEvent & { account?: string };

const EMPTY: ScheduledMeetings = Object.freeze({ status: "idle", meetings: Object.freeze([]), reconnect: Object.freeze([]) });

/**
 * The meetings to show after an answer that worked: what Google sent, plus
 * the meetings already shown for any calendar it did not answer for, so a
 * hiccup on one account does not blank that account. Deduped by id (the
 * answer's copy wins), soonest first.
 */
export function mergeAnswer(
  previous: readonly CalendarEvent[],
  answer: { meetings: readonly CalendarEvent[]; unanswered: readonly string[] },
): CalendarEvent[] {
  const missed = new Set(answer.unanswered);
  const kept = previous.filter((m) => missed.has((m as AccountedEvent).account ?? ""));
  const byId = new Map<string, CalendarEvent>();
  for (const meeting of [...kept, ...answer.meetings]) byId.set(meeting.id, meeting);
  return [...byId.values()].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
}

let state: ScheduledMeetings = EMPTY;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): ScheduledMeetings {
  return state;
}

/** Replace what the surfaces show. Exported for the source and for tests. */
export function setScheduledMeetings(next: ScheduledMeetings): void {
  state = next;
  for (const listener of listeners) listener();
  // The Mac app's menu bar names the same meetings (boards j1-j3).
  tellShellUpcoming(next.meetings);
  if (next === EMPTY) return;
  // A calendar that didn't answer can hold a meeting nobody was told of, so the widget never calls that day free.
  const complete = !next.unavailable && !next.unanswered?.length && next.reconnect.length === 0;
  showOnHomeWidget(next.status === "ready" ? next.meetings : null, complete);
}

/**
 * Back to nothing known, on sign-out. `settled` is false while the app is still finding out who is signed in, as on
 * every launch: the home screen then keeps the day it has, or opening the app offline would wipe it.
 */
export function clearScheduledMeetings({ settled = true }: { settled?: boolean } = {}): void {
  if (state !== EMPTY) setScheduledMeetings(EMPTY);
  if (settled) showOnHomeWidget(null);
}

export function useScheduledMeetings(): ScheduledMeetings {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Set by the mounted source: ask Google again now, after a setting changed. */
let refreshNow: (() => void) | null = null;

/** Read today's meetings again now, rather than at the next five-minute tick. */
export function refreshScheduledMeetings(): void {
  refreshNow?.();
}

/** How often the day is asked of Google again while the app is open. */
export const SCHEDULED_REFRESH_MS = 5 * 60 * 1000;

/** Local midnight to the next one, around `now`: "today" on this device's clock. */
export function todayWindow(now: number): { from: number; to: number } {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { from: start.getTime(), to: end.getTime() };
}

/**
 * Keep the store filled while somebody is signed in: on mount, every five
 * minutes, and when the app comes back to the front.
 *
 * `enabled` rather than a conditional call, as `useMeetingsSetup` argues: the
 * hook runs on every render, and what waits for a session is the request.
 */
export function useScheduledMeetingsSource({ enabled, settled = true }: { enabled: boolean; settled?: boolean }): void {
  const convex = useConvex();
  useEffect(() => {
    if (!enabled) {
      clearScheduledMeetings({ settled });
      return;
    }
    let stopped = false;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const day = todayWindow(Date.now());
        const answer = await convex.action(api.functions.meetingCalendar.upcomingMeetings, day);
        // An answer that crossed midnight is about yesterday: the next refresh asks about today.
        if (stopped || Date.now() >= day.to) return;
        if (answer.ok) {
          setScheduledMeetings({
            status: "ready",
            meetings: mergeAnswer(state.meetings, answer),
            reconnect: answer.reconnect,
            unanswered: answer.unanswered,
            unavailable: false,
          });
        } else if (answer.refused === "no_calendar") {
          setScheduledMeetings({ status: "none", meetings: [], reconnect: [] });
        } else if (answer.refused === "unavailable") {
          // Keep what was there, and say so: a Google hiccup is not an empty day.
          setScheduledMeetings({
            ...state,
            status: state.status === "idle" ? "ready" : state.status,
            unavailable: true,
          });
        }
        // Invalid or rate-limited requests keep what was there.
      } catch {
        // Offline or signed out mid-request: the next refresh asks again.
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    refreshNow = () => void refresh();
    const timer = setInterval(() => void refresh(), SCHEDULED_REFRESH_MS);
    const appState = AppState.addEventListener("change", (next) => {
      if (next === "active") void refresh();
    });
    return () => {
      stopped = true;
      refreshNow = null;
      clearInterval(timer);
      appState.remove();
    };
  }, [convex, enabled, settled]);
}
