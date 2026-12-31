import { isNotePath } from "../../shared/src/fileKinds.cjs";
import { safeNotePath } from "../../shared/src/notePath";

/**
 * Where a meeting was saved while it was still recording.
 *
 * Each batch of new words saves a live note through the throttled sync loop. The first save creates the note; every later one, and the finalize
 * at the end, adds what it lacks. The path is kept because the title, and so
 * the path a fresh finalize would pick, can change while the meeting records;
 * the title is kept so the note's heading can follow a rename.
 */
export interface MeetingCheckpoint {
  path: string;
  /** The title the note was first written under. */
  title: string;
  /** The project the note was first written with, so one set since is written at the end, and one set in the note stays. */
  project?: string;
  /** When this device last saved the note, in epoch milliseconds. */
  at?: number;
  /** Reconstruct the last machine-written transcript before accepting late chunks. */
  segmentIds?: string[];
  /** Local only. Distinguish same-ID revisions from changes made in the note. */
  segmentWords?: string[];
  flagOffsets?: number[];
  /**
   * The server answered this save, and no other has been sent since. It is what lets the next words be added after a
   * restart: without it nobody can say whether a phrase missing from the note was never saved or was taken out.
   */
  settled?: true;
  /** A save that was sent and not answered yet. Written down before it goes, so a restart knows to ask (`settle`). */
  trying?: CheckpointAttempt;
}

/** One live save on its way, with what the note will hold if it lands. */
export interface CheckpointAttempt {
  workspaceId: string;
  /** Absent for the save that makes the note. */
  etag?: string;
  /** The exact text, kept only when the server will know the same save again (`resendable`). */
  text?: string;
  segmentIds: string[];
  segmentWords: string[];
  flagOffsets: number[];
}

/**
 * A version that names one revision of one note, which the server will never use again. It remembers a note's last 64
 * saves by this version and the text (`packages/collaboration/src/replace.js`), so the same save sent again soon
 * changes the note once, even when somebody edited it in between. A hash of the text promises neither.
 */
export const resendable = (etag: string | undefined): etag is string => etag !== undefined && etag.startsWith("c2.");

/** What the note holds once `attempt` has landed. */
export function settledAs({ path, title, project, at }: MeetingCheckpoint, { segmentIds, segmentWords, flagOffsets }: CheckpointAttempt): MeetingCheckpoint {
  return { path, title, ...(project === undefined ? {} : { project }), segmentIds, segmentWords, flagOffsets, settled: true, ...(at === undefined ? {} : { at }) };
}

const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((each) => typeof each === "string");

function parseAttempt(value: unknown): CheckpointAttempt | null {
  if (typeof value !== "object" || value === null) return null;
  const { workspaceId, etag, text, segmentIds, segmentWords, flagOffsets } = value as Record<string, unknown>;
  if (typeof workspaceId !== "string" || !strings(segmentIds) || !strings(segmentWords) || segmentWords.length !== segmentIds.length) return null;
  if (!Array.isArray(flagOffsets) || !flagOffsets.every((offset) => Number.isFinite(offset))) return null;
  if ((etag !== undefined && typeof etag !== "string") || (text !== undefined && typeof text !== "string")) return null;
  return { workspaceId, segmentIds, segmentWords, flagOffsets, ...(etag === undefined ? {} : { etag }), ...(text === undefined ? {} : { text }) };
}

/**
 * A checkpoint read back off a device, or `null`. The path becomes a key in a
 * read and a write against the customer's own storage, so it is re-validated
 * the way `parseContinuation` validates its own.
 */
export function parseCheckpoint(value: unknown): MeetingCheckpoint | null {
  if (typeof value !== "object" || value === null) return null;
  const { path, title, project, at } = value as Record<string, unknown>;
  if (typeof path !== "string" || path === "" || safeNotePath(path) !== path || !isNotePath(path)) return null;
  if (typeof title !== "string") return null;
  const segmentIds = "segmentIds" in value && Array.isArray(value.segmentIds) &&
    value.segmentIds.every((id) => typeof id === "string") ? value.segmentIds as string[] : undefined;
  const segmentWords = segmentIds && "segmentWords" in value && Array.isArray(value.segmentWords) &&
    value.segmentWords.length === segmentIds.length && value.segmentWords.every(word => typeof word === "string")
    ? value.segmentWords as string[] : undefined;
  const flagOffsets = "flagOffsets" in value && Array.isArray(value.flagOffsets) &&
    value.flagOffsets.every(offset => Number.isFinite(offset)) ? value.flagOffsets as number[] : undefined;
  // An attempt nobody can read is still an attempt: the save before it is not the last word.
  const sent = (value as { trying?: unknown }).trying;
  const trying = parseAttempt(sent);
  const settled = (value as { settled?: unknown }).settled === true && sent === undefined;
  return { path, title, ...(typeof project === "string" ? { project } : {}), ...(settled ? { settled } : {}), ...(trying ? { trying } : {}), ...(flagOffsets ? { flagOffsets } : {}), ...(segmentWords ? { segmentWords } : {}), ...(segmentIds ? { segmentIds } : {}), ...(typeof at === "number" && Number.isFinite(at) ? { at } : {}) };
}
