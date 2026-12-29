import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import { safeNotePath } from "../console/nav";

/**
 * Where a meeting was saved while it was still recording.
 *
 * A recording writes its note about once a minute (`CHECKPOINT_EVERY_MS`), so
 * the device is never the only copy of more than the last minute of somebody's
 * meeting. The first save creates the note; every later one, and the finalize
 * at the end, adds what it lacks. The path is kept because the title, and so
 * the path a fresh finalize would pick, can change while the meeting records;
 * the title is kept so the note's heading can follow a rename.
 */
export interface MeetingCheckpoint {
  path: string;
  /** The title the note was first written under. */
  title: string;
  /** When this device last saved the note, in epoch milliseconds. */
  at?: number;
  /** Reconstruct the last machine-written transcript before accepting late chunks. */
  segmentIds?: string[];
  /** Local only. Distinguish same-ID revisions from changes made in the note. */
  segmentWords?: string[];
  flagOffsets?: number[];
}

/** How often a recording meeting is saved into its note. */
export const CHECKPOINT_EVERY_MS = 60_000;

/**
 * A checkpoint read back off a device, or `null`. The path becomes a key in a
 * read and a write against the customer's own storage, so it is re-validated
 * the way `parseContinuation` validates its own.
 */
export function parseCheckpoint(value: unknown): MeetingCheckpoint | null {
  if (typeof value !== "object" || value === null) return null;
  const { path, title, at } = value as Record<string, unknown>;
  if (typeof path !== "string" || path === "" || safeNotePath(path) !== path || !isNotePath(path)) return null;
  if (typeof title !== "string") return null;
  const segmentIds = "segmentIds" in value && Array.isArray(value.segmentIds) &&
    value.segmentIds.every((id) => typeof id === "string") ? value.segmentIds as string[] : undefined;
  const segmentWords = segmentIds && "segmentWords" in value && Array.isArray(value.segmentWords) &&
    value.segmentWords.length === segmentIds.length && value.segmentWords.every(word => typeof word === "string")
    ? value.segmentWords as string[] : undefined;
  const flagOffsets = "flagOffsets" in value && Array.isArray(value.flagOffsets) &&
    value.flagOffsets.every(offset => Number.isFinite(offset)) ? value.flagOffsets as number[] : undefined;
  return { path, title, ...(flagOffsets ? { flagOffsets } : {}), ...(segmentWords ? { segmentWords } : {}), ...(segmentIds ? { segmentIds } : {}), ...(typeof at === "number" && Number.isFinite(at) ? { at } : {}) };
}

/** Whether a checkpoint is due for this record now. */
export function checkpointDue(previous: MeetingCheckpoint | undefined, now: number): boolean {
  return previous?.at === undefined || now - previous.at >= CHECKPOINT_EVERY_MS;
}
