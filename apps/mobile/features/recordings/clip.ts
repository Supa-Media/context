/**
 * What a kept clip belongs to and what comes back for it, stated here so recording needs no app's package.
 *
 * Every recording on people's devices was made by Meetings, so an id has the shape Meetings gives one and it names
 * the folder the audio is in. `meetingsProtocol.test.ts` holds these equal to Meetings' own.
 */
const RECORDING_ID = /^mtg_[0-9abcdefghjkmnpqrstvwxyz]{20}$/;

export function isRecordingId(value: unknown): boolean {
  return typeof value === "string" && RECORDING_ID.test(value);
}

export const CLIP_CHANNELS = ["mic", "system", "mixed"] as const;

/** One utterance, in milliseconds from the start of the recording. The same id replaces the same row. */
export interface TranscriptSegment {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  speaker: string | null;
  channel: (typeof CLIP_CHANNELS)[number];
  confidence: number | null;
}
