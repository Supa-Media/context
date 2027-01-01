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

/** Where one meeting stands, or `null` when this device owes it nothing. */
export function placeOf(record: MeetingRecord): keyof MeetingsWaiting | null {
  const { session, acked } = record;
  if (record.discarding || isLive(session.state)) return "working";
  if (meetingNeedsAttention(record)) return "stuck";
  if (session.state === "complete") {
    if (record.leftOver !== undefined) return "onlyHere";
    const held = new Set(acked.segmentIds);
    // Words still to be sent come before notes that can't be: those are named once the words are in.
    if (session.transcript.some(({ id }) => !held.has(id))) return record.rejection === undefined ? "working" : "stuck";
    return notesOnlyOnDevice(record) ? "onlyHere" : null;
  }
  if (session.state === "empty") return null;
  // Refused with nothing to try again: only a meeting that captured nothing is, and it holds nothing to lose.
  if (record.rejection !== undefined) return hasNothingCaptured(session) ? null : "stuck";
  // One the Mac app holds in its own queue too: when that queue can't send it, only asking again finds out and saves it.
  return "working";
}
