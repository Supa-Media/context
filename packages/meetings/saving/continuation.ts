import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import { safeNotePath } from "@context/shared/src/notePath";
import { isMeetingId } from "../src/protocol.js";

/**
 * The note a resumed recording is added to.
 *
 * A meeting picked back up is not the first session reopened. `complete` stays
 * terminal, by the contract and for its reason — once the note is in the
 * bucket, the note is the meeting. What resuming makes is a **part**: a new
 * session, with its own id, recorded exactly like any other, whose finalize
 * splices it into the note that is already there (`continueMeetingNote` in
 * `@context/meetings/note`) instead of creating one.
 *
 * Client-local like `destination`, and for the same reason: it is this
 * device's knowledge of where a request it has not made yet is going, and the
 * session that request carries is the contract's shape, not widened here.
 * Written once, when Resume is pressed, from whatever answered "what is this
 * meeting so far" at that moment — the note itself, or this device's own
 * record of the part before — and never re-derived at finalize, when the note
 * may have moved on.
 */
export interface MeetingContinuation {
  /** Where the note was when Resume was pressed. The finalize reads it there. */
  path: string;
  /** The meeting the note says it is: its first part's id, from `meeting-id`. */
  meetingId: string;
  /** How much of the meeting the note already held. Every clock in this part moves by it. */
  offsetMs: number;
  /** When the meeting last stopped, for the seam's "18m after it stopped". */
  previousEndedAt: string | null;
  /** Which part this is — 2 for the first resume. Drawn, never written. */
  part: number;
}

/** A continuation read back off a device, or `null` for anything that is not one. */
export function parseContinuation(value: unknown): MeetingContinuation | null {
  if (typeof value !== "object" || value === null) return null;
  const { path, meetingId, offsetMs, previousEndedAt, part } = value as Record<string, unknown>;
  if (typeof path !== "string" || path === "" || safeNotePath(path) !== path || !isNotePath(path)) return null;
  if (!isMeetingId(meetingId)) return null;
  if (typeof offsetMs !== "number" || !Number.isFinite(offsetMs) || offsetMs < 0) return null;
  if (previousEndedAt !== null && (typeof previousEndedAt !== "string" || !Number.isFinite(Date.parse(previousEndedAt)))) {
    return null;
  }
  if (typeof part !== "number" || !Number.isInteger(part) || part < 2) return null;
  return { path, meetingId: meetingId as string, offsetMs, previousEndedAt, part };
}
