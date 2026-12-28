import { meetingPeople } from "@context/meetings/filter";
import { parseDuration } from "@context/meetings/note";
import { noteProperties } from "../../../../mcp/src/lists.js";
import { dayHeading, duration, sourceLabel, timeOfDay } from "../format";
import type { MeetingRecord } from "../record";
import { recordedSoFarMs } from "../resume";

/** Names said before the rest are counted. */
const NAMED = 3;

/** `Mara, Jonah`, or `Mara, Jonah, Ife and 4 more`. */
export function peopleLine(names: readonly string[]): string {
  const known = names.map((name) => name.trim()).filter(Boolean);
  return known.length <= NAMED ? known.join(", ") : `${known.slice(0, NAMED).join(", ")} and ${known.length - NAMED} more`;
}

/** `Today, 10:02 AM`, `Yesterday, 4:30 PM`, `Tue, Dec 15, 10:02 AM`. */
export function startedLine(iso: string, now: number, locale?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const yesterday = new Date(midnight);
  yesterday.setDate(yesterday.getDate() - 1);
  const day = at.getTime() >= midnight.getTime() ? "Today" : at.getTime() >= yesterday.getTime() ? "Yesterday" : dayHeading(iso, locale);
  return `${day}, ${timeOfDay(iso, locale)}`;
}

/**
 * The quiet line under the title: when, how long, who. What is not known is
 * left out rather than guessed; the call is named only when one was heard.
 */
export function meetingFacts(record: MeetingRecord, { live, now, locale }: { live: boolean; now: number; locale?: string }): string[] {
  const { session } = record;
  return [
    // A part picked back up began a minute ago; the meeting did not.
    record.continues === undefined ? startedLine(session.startedAt, now, locale) : "",
    live ? "" : duration(recordedSoFarMs(record)),
    peopleLine(session.attendees.filter((attendee) => attendee.self !== true).map((attendee) => attendee.name ?? "")),
    session.source.kind === "unknown" || session.source.kind === "in-person" ? "" : sourceLabel(session.source),
  ].filter((part) => part !== "");
}

/**
 * The same line for the note the meeting became, from its front matter; `null`
 * for a note that is not a recorded meeting's.
 */
export function noteFacts(markdown: string, now: number, locale?: string): string | null {
  const kept = noteProperties(markdown) as Record<string, string | string[] | undefined>;
  if (kept.type !== "meeting" || typeof kept.started !== "string") return null;
  const length = typeof kept.duration === "string" ? parseDuration(kept.duration) : 0;
  return [startedLine(kept.started, now, locale), length > 0 ? duration(length) : "", peopleLine(meetingPeople(kept.attendees))].filter(Boolean).join(" · ") || null;
}
