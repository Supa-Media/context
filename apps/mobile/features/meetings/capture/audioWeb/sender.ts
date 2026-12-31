import { deliverChunk } from "@context/recordings";
import { toBase64 } from "@context/recordings/browser";
import { currentTypingEpoch } from "../../../offline/epoch";
import type { TranscriptSegment } from "../../protocol";
import type { RecorderError } from "../index";
import { audioSpool, releaseChunk, spoolChanged, type SpooledChunk } from "../../../recordings/spool";
import type { talkTimeline } from "../../../recordings/talkTimeline";
import type { ChunkTranscriber } from "../../../recordings/transcriber";
import { CHUNK_FAILED, NO_SPEECH } from "../../../recordings/messages";

export function createWebSender(deps: {
  local: boolean;
  session(): string;
  epoch(): number;
  visitor(): boolean;
  sameAccount(): void;
  engine(): ChunkTranscriber | null;
  report(error: RecorderError): void;
  emit(segment: TranscriptSegment): void;
  segmentListeners: Set<(segment: TranscriptSegment) => void>;
  talk: ReturnType<typeof talkTimeline>;
  persist(): Promise<void> | undefined;
}) {
  const { local, sameAccount, engine, report, emit, segmentListeners, talk } = deps;
  const inFlight = new Set<Promise<void>>();

  /**
   * Start a send and forget about it.
   *
   * The line that keeps the microphone off the network's critical path: the
   * caller has already reopened recording by the time anything here is awaited.
   */
  function dispatch(
    blob: Blob,
    mimeType: string,
    chunkId: string,
    offsetMs: number,
    durationMs: number,
    kept?: SpooledChunk,
  ): void {
    const run = send(blob, mimeType, chunkId, offsetMs, durationMs, kept)
      .catch(() => {
        if (!kept) report({ recoverable: true, message: CHUNK_FAILED });
        else if (local) report({ recoverable: true, message: "Transcription is delayed. Keep this tab open while Context retries." });
      })
      .finally(() => {
        inFlight.delete(run);
        if (kept) {
          releaseChunk(kept);
          spoolChanged();
        }
      });
    inFlight.add(run);
  }

  /** Wait for what is already out. Only ever called with the stream released. */
  async function drainSends(): Promise<void> {
    await Promise.allSettled([...inFlight]);
  }

  async function send(
    blob: Blob,
    mimeType: string,
    chunkId: string,
    offsetMs: number,
    durationMs: number,
    kept?: SpooledChunk,
  ): Promise<void> {
    const owner = deps.session();
    const started = deps.epoch();
    const spool = deps.visitor() ? null : audioSpool();
    const audioBase64 = kept && spool ? await spool.read(kept) : await toBase64(blob);
    if (audioBase64.length === 0) return;

    const transcriber = engine();
    if (transcriber === null) return;

    await deliverChunk({
      current() {
        sameAccount();
        return owner === deps.session() && started === currentTypingEpoch();
      },
      recognize: () => transcriber.transcribe({ audioBase64, mimeType, chunkId, offsetMs, durationMs }),
      async commit({ segments, refusedSegments }) {
        if (segments.length && !segmentListeners.size) return false;
        if (!segments.length && refusedSegments > 0) report({ recoverable: true, message: NO_SPEECH });
        for (const segment of segments) emit(withSpeakerSide(segment));
        if (kept && spool && segments.length) await deps.persist();
        return true;
      },
      confirm: () => { if (kept && spool) return spool.confirm(kept); },
    });
  }

  /**
   * The segment, with the side that was louder while it was said, when the
   * meeting has a call to compare against. Otherwise exactly what the engine
   * said (`mixed`), so a room meeting never gains a speaker.
   */
  function withSpeakerSide(segment: TranscriptSegment): TranscriptSegment {
    const channel = talk.channelFor(segment.startMs, segment.endMs);
    return channel === null ? segment : { ...segment, channel };
  }

  return { inFlight, dispatch, drainSends };
}
