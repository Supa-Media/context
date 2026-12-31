import { createRecordings, isMicrophoneRefused, type RecordingSession, type RecordingScope } from "@context/sdk/recordings";
import { chunkIdFor, segmentIdFor } from "@context/recordings/chunks";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION, NO_TRANSCRIPTION_CONSENT } from "@context/shared";
import { currentAccount } from "../../offline/account";
import { currentTypingEpoch } from "../../offline/epoch";
import type { TranscriptSegment } from "../protocol";
import type { CaptureOptions, MeetingRecorder, RecorderError, RecorderState } from "./index";
import { notesOnlyRecorder } from "./notesOnly";
import { audioSpool, claimChunk, memorySpool, releaseChunk, spoolChanged } from "../../recordings/spool";
import { blockedByConsent, cloudTranscriptionAllowed, consentWithdrawn, onTranscriptionConsentChange, resolveCloudTranscriber } from "../../recordings/transcriber";
import { captureOffline } from "../../recordings/connectivity";
import { meterLevel, publishRecorderLevel, publishRecorderSplit } from "../../recordings/level";
import { publishPreview } from "../../recordings/preview";
import { talkTimeline } from "./talkTimeline";
import { browserName } from "./browser";
import { callAudioGivenUp, noteCallAudioShare, readCallAudioMemory } from "./callAudioMemory";
import { IOS_BACKGROUND_UNAVAILABLE } from "./phoneAudio/messages";
import {
  ALREADY_RECORDING, CALL_AUDIO_ROOM, INTERRUPTED, MIC_DENIED, MIC_LOST, NO_SESSION_ID, NO_TRANSCRIBER, SYSTEM_AUDIO_UNSHARED,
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
  let offConsent: (() => void) | undefined;
  let withdrawal: Promise<void> | undefined;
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
      const chunkId = chunkIdFor(chunk.recordingId, chunk.sequence);
      const result = await engine.transcribe({
        audioBase64, chunkId,
        offsetMs: chunk.startMs, durationMs: chunk.endMs - chunk.startMs, mimeType: chunk.mimeType,
      });
      if (!result.segments.length && !(result.refusedSegments > 0)) throw Error(NO_TRANSCRIBER);
      return result.segments.map((row, index) => ({
        // Convex leaves holes where the engine returned blank rows.
        ordinal: row.id.startsWith(chunkId + "-") && /^\d+$/.test(row.id.slice(chunkId.length + 1))
          ? Number(row.id.slice(chunkId.length + 1)) : index,
        text: row.text, startMs: row.startMs, endMs: row.endMs,
        speaker: row.speaker ?? undefined, confidence: row.confidence ?? undefined,
      }));
    },
    attachment: {
      id: () => options?.sessionId ?? "", spool, epoch, claim: claimChunk,
      get bindLocalQueue() { return visitor ? undefined : options?.bindLocalQueue; },
      release(row) { releaseChunk(row); spoolChanged(); },
      async commit({ recordingId, chunkId, segments: rows }) {
        const binding = options;
        if (binding?.sessionId !== recordingId || !scope.isCurrent()) throw Error("Recording changed");
        if ((rows.length && !segments.size) || (!visitor && !binding.persistTranscript)) throw Error("Note unavailable");
        for (const row of rows) {
          // Retain the same IDs as the original queue on retry.
          const match = /-(?:microphone|mixed)-(\d+)-s(\d+)$/.exec(row.id);
          const chunk = match && chunkIdFor(recordingId, Number(match[1]));
          const index = match && Number(match[2]);
          const id = chunk && index !== null
            ? row.engine === "cloud" ? `${chunk}-${index}` : segmentIdFor(chunk, index)
            : row.id;
          const channel = row.source === "mixed" ? talk.channelFor(row.startMs, row.endMs) ?? "mixed"
            : row.source === "microphone" ? "mic" : row.source;
          for (const emit of segments) emit({
            id, startMs: row.startMs, endMs: row.endMs, channel, text: row.text,
            confidence: row.confidence ?? null, speaker: row.speaker ?? null,
          });
        }
        const batch = /-(?:microphone|mixed)-(\d+)$/.exec(chunkId);
        const local = caps.localSpeech && /-(?:mic|system)-\d+-s000$/.test(chunkId) ? chunkId.slice(0, -5) : undefined;
        await binding.persistTranscript?.(batch ? chunkIdFor(recordingId, Number(batch[1])) : local);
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
      if (issue === "back") { report({ recoverable: true, kind: "capture-back", message: INTERRUPTED }); return; }
      if (issue === "background") {
        report({ recoverable: true, kind: "background-unavailable", message: IOS_BACKGROUND_UNAVAILABLE });
      } else if (issue === "unshared") {
        if (service.capabilities.systemAudioNeedsPicker) noteCallAudioShare(false);
        report({ recoverable: true, kind: "call-audio-missing", message: SYSTEM_AUDIO_UNSHARED });
      } else report({ recoverable: true, message: message ?? INTERRUPTED });
    },
  };
  const service = await createRecordings(scope);
  const caps = service.capabilities;
  const audio = caps.microphone || caps.systemAudio;
  return {
    requiresDurableStore: true,
    visitorAudio: visitor ? { spool, current: scope.isCurrent } : undefined,
    async forgetVisitorAudio(id) {
      if (visitor) await spool.forgetMeeting(id);
    },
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
      // A speech-capable shell always uses its own private local queue.
      const cloud = cloudTranscriptionAllowed() && (!caps.localSpeech || (!visitor && caps.retainAudio));
      const request = { cancelled: false };
      opening = request;
      withdrawal = undefined;
      let withdrawn = false;
      let erase = false;
      offConsent?.();
      offConsent = cloud ? onTranscriptionConsentChange(() => {
        if (cloudTranscriptionAllowed() || withdrawn) return;
        withdrawn = true;
        offConsent?.();
        // Lost connectivity or an unmounted consent query is not a deletion request.
        erase = consentWithdrawn();
        if (take) withdrawal = (erase ? take.discard() : take.stop().then(() => {})).catch(() => { held = 1; });
        report({ recoverable: false, message: NO_TRANSCRIPTION_CONSENT });
      }) : undefined;
      try {
        const session = await service.start({
          sources: system && caps.microphone ? ["mixed"] : caps.microphone ? ["microphone"] : ["system"],
          locale: Intl.DateTimeFormat().resolvedOptions().locale || "en-US",
          transcription: cloud ? { mode: "local-first", consentId: consent } : { mode: "local-only" },
        });
        if (withdrawn) {
          if (erase) await session.discard(); else await session.stop();
          throw Error(NO_TRANSCRIPTION_CONSENT);
        }
        if (request.cancelled || !scope.isCurrent()) {
          await session.stop();
          return;
        }
        take = session;
      } catch (error) {
        if (request.cancelled || !scope.isCurrent()) return;
        throw isMicrophoneRefused(error) ? Error(MIC_DENIED) : error;
      } finally {
        if (!take) offConsent?.();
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
        if (lost && take) {
          // A shared tab can outlive the microphone. Keep the indicator up until
          // both sources have been stopped, even when the last write fails.
          const closing = take;
          const stopped = () => {
            if (take === closing && state !== "stopped") report({ recoverable: false, message: MIC_LOST });
          };
          void closing.stop().then(stopped, () => { held = 1; stopped(); });
          return;
        }
        report({ recoverable: true, message: event.reason === "storage" ? TAB_ONLY : NO_TRANSCRIBER });
      });
    },
    async pause() { if (take && state === "recording") { await take.pause(); state = "paused"; publishPreview(take.id, ""); } },
    async resume() { if (take && state === "paused") { await take.resume(); state = "recording"; } },
    async stop() {
      if (opening) {
        opening.cancelled = true;
        state = "stopped";
        return;
      }
      if (!take || state === "stopped") return;
      try {
        if (withdrawal) return await withdrawal;
        const result = await take.stop();
        // The visitor's private spool is invisible to the controller's audio counts.
        if (visitor) await take.drain();
        if (result.transcription === "pending" && !caps.retainAudio) held = 1;
      } catch (error) {
        // A protected but unsealed final slice must never become terminally empty.
        held = 1;
        throw error;
      } finally {
        state = "stopped";
        offConsent?.();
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
