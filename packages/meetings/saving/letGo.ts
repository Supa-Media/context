import type { MeetingRecord } from "./record";
import { wouldBeLost } from "./unsaved";
import { placeOf } from "./waiting";

const HOUR = 60 * 60_000;
/** How long after it ended a finished meeting stays in a browser. */
export const KEPT_MS = 7 * 24 * HOUR;
/** In a browser that is nearly full. */
export const KEPT_WHEN_FULL_MS = 24 * HOUR;

/** The meeting a record is part of: its own id, or the first part's when it continues one. */
export function meetingIdOf(record: Pick<MeetingRecord, "continues" | "session">): string {
  return record.continues?.meetingId ?? record.session.id;
}

/**
 * Whether a finished meeting's record is only a copy of its note by now, so that a browser may let it go.
 *
 * `records` is every record of the workspace on this device. What this can't know is asked by the caller: that no sound
 * of it is kept, that no other tab has it, and that the note is there. A later part is never let go: nothing has
 * checked its words against the note.
 */
export function mayLetGo(record: MeetingRecord, records: readonly MeetingRecord[], now: number, full: boolean): boolean {
  const { session } = record;
  if (session.state !== "complete" || !session.notePath || record.noteChecked !== true) return false;
  if (record.rejection !== undefined || record.discarding || record.handedOver || record.localQueue !== undefined) return false;
  if (wouldBeLost(record) || placeOf(record) !== null || record.continues !== undefined) return false;
  const ended = Date.parse(session.endedAt ?? "");
  if (!(now - ended >= (full ? KEPT_WHEN_FULL_MS : KEPT_MS))) return false;
  return !records.some((other) =>
    other.session.id !== session.id && meetingIdOf(other) === session.id && other.session.state !== "complete" && other.session.state !== "empty");
}
