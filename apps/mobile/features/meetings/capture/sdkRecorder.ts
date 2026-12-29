import { createRecordings, type RecordingSession, type RecordingScope } from "@context/sdk/recordings";
import { chunkIdFor, segmentIdFor } from "@context/recordings/chunks";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION, NO_TRANSCRIPTION_CONSENT } from "@context/shared";
import { currentAccount } from "../../offline/account";
import { currentTypingEpoch } from "../../offline/epoch";
import type { TranscriptSegment } from "../protocol";
import type { CaptureOptions, MeetingRecorder, RecorderError, RecorderState } from "./index";
import { notesOnlyRecorder } from "./notesOnly";
import { audioSpool, claimChunk, memorySpool, releaseChunk, spoolChanged } from "./spool";
import { blockedByConsent, cloudTranscriptionAllowed, resolveCloudTranscriber } from "./transcriber";
import { captureOffline } from "./connectivity";
import { meterLevel, publishRecorderLevel, publishRecorderSplit } from "./level";
import { publishPreview } from "./preview";
import { talkTimeline } from "./talkTimeline";
import { browserName } from "./browser";
import { callAudioGivenUp, noteCallAudioShare, readCallAudioMemory } from "./callAudioMemory";
import { IOS_BACKGROUND_UNAVAILABLE } from "./phoneAudio/messages";
import {
  ALREADY_RECORDING, CALL_AUDIO_ROOM, MIC_LOST, NO_SESSION_ID, NO_TRANSCRIBER, SYSTEM_AUDIO_UNSHARED,
  TAB_ONLY, callAudioSkipped,
} from "./audioWeb/messages";

// The controller owns the note and its offline receipts. Device selection,
// capture, recognition, and session controls belong to the recording SDK.
export async function sdkRecorder(workspaceId: string, visitorId?: string): Promise<MeetingRecorder> {
  const account = currentAccount();
  const epoch = currentTypingEpoch();
  const visitor = visitorId !== undefined;
  const spool = visitor ? memorySpool() : audioSpool();
  if (!spool || (!account && !visitor)) return notesOnlyRecorder("web");
  const segments = new Set<(segment: TranscriptSegment) => void>();
  const errors = new Set<(error: RecorderError) => void>();
  const report = (error: RecorderError) => {
    for (const listener of errors) { try { listener(error); } catch { /* UI only */ } }
  };
  let opening: { cancelled: boolean } | undefined;
  let take: RecordingSession | undefined;
  let options: CaptureOptions | undefined;
  let state: RecorderState = "idle";
  let held = 0;
  let detach: (() => void) | undefined;
  const talk = talkTimeline();
  const consent = String(CLOUD_TRANSCRIPTION_CONSENT_VERSION);
  const scope: RecordingScope = {
    ownerId: account ?? visitorId!, workspaceId,
    isCurrent: () => epoch === currentTypingEpoch() && account === currentAccount(),
    canUpload: id => id === consent && cloudTranscriptionAllowed() && !captureOffline(),
    async beforeUpload(recording) {
      if (options?.sessionId !== recording.id) throw Error("Recording ended");
      if (!visitor) await options.markCloud?.();
    },
    async cloud(audioBase64, chunk) {
      const engine = resolveCloudTranscriber();
      if (!engine || engine.transcribesAt !== "cloud" || captureOffline()) throw Error(NO_TRANSCRIBER);
      const result = await engine.transcribe({
        audioBase64, chunkId: chunkIdFor(chunk.recordingId, chunk.sequence),
        offsetMs: chunk.startMs, durationMs: chunk.endMs - chunk.startMs, mimeType: chunk.mimeType,
      });
      if (result.refusedSegments && !result.segments.length) throw Error(NO_TRANSCRIBER);
      return result.segments.map(row => ({
        text: row.text, startMs: row.startMs, endMs: row.endMs,
        speaker: row.speaker ?? undefined, confidence: row.confidence ?? undefined,
      }));
    },
    attachment: {
      id: () => options?.sessionId ?? "", spool, epoch, claim: claimChunk,
      release(row) { releaseChunk(row); spoolChanged(); },
      async commit({ recordingId, chunkId, segments: rows }) {
        const binding = options;
        if (binding?.sessionId !== recordingId || !scope.isCurrent()) throw Error("Recording changed");
        if (rows.length && (!segments.size || (!visitor && !binding.persistTranscript))) throw Error("Note unavailable");
        for (const row of rows) {
          // Retain the same IDs as the original queue on retry.
          const match = /-(?:microphone|mixed)-(\d+)-s(\d+)$/.exec(row.id);
          const id = match ? segmentIdFor(chunkIdFor(recordingId, Number(match[1])), Number(match[2])) : row.id;
          const channel = talk.channelFor(row.startMs, row.endMs) ??
            (row.source === "microphone" ? "mic" : row.source);
          for (const emit of segments) emit({
            id, startMs: row.startMs, endMs: row.endMs, channel, text: row.text,
            confidence: row.confidence ?? null, speaker: row.speaker ?? null,
          });
        }
        if (rows.length) await binding.persistTranscript?.();
        return { chunkId, revision: chunkId };
      },
    },
    onLevel(mic, system, atMs) {
      const you = meterLevel(mic), call = meterLevel(system);
      publishRecorderLevel(you === null && call === null ? null : Math.max(you ?? 0, call ?? 0));
      publishRecorderSplit({ you, call });
      talk.note(atMs, you, call);
    },
    onInput(issue, message) {
      if (issue === "shared") { noteCallAudioShare(true); return; }
      if (issue === "background") {
        report({ recoverable: true, kind: "background-unavailable", message: IOS_BACKGROUND_UNAVAILABLE });
      } else if (issue === "unshared") {
        if (service.capabilities.systemAudioNeedsPicker) noteCallAudioShare(false);
        report({ recoverable: true, kind: "call-audio-missing", message: SYSTEM_AUDIO_UNSHARED });
      } else report({ recoverable: true, message: message ?? MIC_LOST });
    },
  };
  const service = await createRecordings(scope);
  const caps = service.capabilities;
  const audio = caps.microphone || caps.systemAudio;
  return {
    capability: { audio, systemAudio: caps.systemAudio, systemAudioNeedsPicker: caps.systemAudioNeedsPicker,
      transcribesAt: !audio ? "nowhere" : caps.localSpeech ? "device" : "cloud",
      unavailableReason: audio ? null : MIC_LOST },
    get state() { return state; },
    onSegment(listener) { segments.add(listener); return () => segments.delete(listener); },
    onError(listener) { errors.add(listener); return () => errors.delete(listener); },
    async start(input) {
      if (!input?.sessionId) throw Error(NO_SESSION_ID);
      if (opening || state === "recording" || state === "paused") throw Error(ALREADY_RECORDING);
      if (!caps.localSpeech && blockedByConsent()) throw Error(NO_TRANSCRIPTION_CONSENT);
      detach?.();
      take = undefined;
      options = input;
      held = 0;
      talk.clear();
      const wants = caps.systemAudio && input.systemAudio;
      const skipped = wants && caps.systemAudioNeedsPicker && callAudioGivenUp(readCallAudioMemory());
      const system = wants && !skipped;
      const cloud = cloudTranscriptionAllowed() && (!visitor || !caps.localSpeech);
      const request = { cancelled: false };
      opening = request;
      try {
        const session = await service.start({
          sources: system && caps.microphone ? ["mixed"] : caps.microphone ? ["microphone"] : ["system"],
          locale: Intl.DateTimeFormat().resolvedOptions().locale || "en-US",
          transcription: cloud ? { mode: "local-first", consentId: consent } : { mode: "local-only" },
        });
        if (request.cancelled || !scope.isCurrent()) {
          await session.stop();
          return;
        }
        take = session;
      } catch (error) {
        if (request.cancelled || !scope.isCurrent()) return;
        throw error;
      } finally {
        opening = undefined;
      }
      state = "recording";
      if (skipped) report({ recoverable: true, kind: "call-audio-skipped", message: callAudioSkipped(browserName()) });
      else if (!wants && caps.systemAudioNeedsPicker) report({ recoverable: true, kind: "call-audio-room", message: CALL_AUDIO_ROOM });
      detach = take.subscribe(event => {
        if (event.type === "partial" && scope.isCurrent() && state === "recording") {
          publishPreview(event.recordingId, event.text);
        }
        if (event.type !== "warning") return;
        const lost = event.reason === "input-lost";
        report({ recoverable: !lost, message: lost ? MIC_LOST : event.reason === "storage" ? TAB_ONLY : NO_TRANSCRIBER });
      });
    },
    async pause() { if (take && state === "recording") { await take.pause(); state = "paused"; } },
    async resume() { if (take && state === "paused") { await take.resume(); state = "recording"; } },
    async stop() {
      if (opening) {
        opening.cancelled = true;
        state = "stopped";
        return;
      }
      if (!take || state === "stopped") return;
      try {
        const result = await take.stop();
        if (result.transcription === "pending" && !caps.retainAudio) held = 1;
      } finally {
        state = "stopped";
        publishPreview(take.id, "");
        publishRecorderLevel(null);
        publishRecorderSplit(null);
      }
    },
    async drain() { await take?.drain(); },
    heldPieces: () => held,
    async shareSystemAudio() { return await take?.shareSystemAudio() ?? false; },
  };
}
