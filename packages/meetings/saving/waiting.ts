import { meetingNeedsAttention } from "./landing";
import { notesOnlyOnDevice, type MeetingRecord } from "./record";
import { hasNothingCaptured, isLive } from "./state";

/** What this device still holds of its meetings, for the place Meetings was turned off. Unsent sound is counted by the recorder. */
export interface MeetingsWaiting {
  /** Still being recorded, saved or removed. While there is one, saving has to keep running. */
  working: string[];
  /** Saving stopped, and trying again may finish them. Nothing does that by itself. */
  stuck: string[];
  /** Their note is finished, and trying again can't add what is only here, such as notes typed after the meeting ended. */
  onlyHere: string[];
}

/**
 * What is waiting, each meeting once.
 *
 * Not `pendingSteps`: a finished meeting whose title changed can owe a step for good, and a refused one owes steps
 * nobody sends. Either would keep saving running for ever after Meetings was turned off.
 */
export function meetingsWaiting(records: readonly MeetingRecord[]): MeetingsWaiting {
  const waiting: MeetingsWaiting = { working: [], stuck: [], onlyHere: [] };
  for (const record of records) {
    const place = placeOf(record);
    if (place) waiting[place].push(record.session.id);
  }
  return waiting;
}

function placeOf(record: MeetingRecord): keyof MeetingsWaiting | null {
  const { session, acked } = record;
  if (record.discarding || isLive(session.state)) return "working";
  if (meetingNeedsAttention(record)) return "stuck";
  if (session.state === "complete") {
    if (record.leftOver !== undefined || notesOnlyOnDevice(record)) return "onlyHere";
    const held = new Set(acked.segmentIds);
    if (session.transcript.every(({ id }) => held.has(id))) return null;
    return record.rejection === undefined ? "working" : "stuck";
  }
  // The Mac app has this one in its own queue, which goes on without this.
  if (session.state === "empty" || record.handedOver) return null;
  // Refused with nothing to try again: only a meeting that captured nothing is, and it holds nothing to lose.
  if (record.rejection !== undefined) return hasNothingCaptured(session) ? null : "stuck";
  return "working";
}
