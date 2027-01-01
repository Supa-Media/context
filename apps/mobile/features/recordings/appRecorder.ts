import { Platform } from "react-native";
import { createRecordings, isMicrophoneRefused, type RecordingSession, type RecordingScope } from "@context/sdk/recordings";
import { chunkIdFor, segmentIdFor } from "@context/recordings/chunks";
import { CLOUD_TRANSCRIPTION_CONSENT_VERSION, NO_TRANSCRIPTION_CONSENT } from "@context/shared";
import { currentAccount } from "../offline/account";
import { currentTypingEpoch } from "../offline/epoch";
import type { TranscriptSegment } from "./clip";
import type { AppRecorder, CaptureOptions, RecorderError, RecorderState } from "./recorder";
import { notesOnlyRecorder } from "./notesOnly";
import { audioSpool, claimChunk, memorySpool, releaseChunk, spoolChanged } from "./spool";
import { blockedByConsent, cloudTranscriptionAllowed, consentWithdrawn, onTranscriptionConsentChange, resolveCloudTranscriber } from "./transcriber";
import { captureOffline } from "./connectivity";
import { meterLevel, publishRecorderLevel, publishRecorderSplit } from "./level";
import { publishPreview } from "./preview";
import { talkTimeline } from "./talkTimeline";
import { browserName } from "./browser";
import { callAudioGivenUp, noteCallAudioShare, readCallAudioMemory } from "./callAudioMemory";
import {
  ALREADY_RECORDING, BROWSER_CANNOT, CALL_AUDIO_ROOM, INTERRUPTED, IOS_BACKGROUND_UNAVAILABLE, MIC_DENIED, MIC_LOST, NO_SESSION_ID, NO_SPEECH,
  NO_TRANSCRIBER, NOT_YET, PHONE_ONLY, SYSTEM_AUDIO_ENDED, SYSTEM_AUDIO_UNSHARED, TAB_ONLY, callAudioSkipped,
} from "./messages";

/** How long nobody has to speak before the recorder says it is quiet. */
const QUIET_MS = 20_000;

// The controller owns the note and its offline receipts. Device selection,
// capture, recognition, and session controls belong to the recording SDK.
export async function appRecorder(workspaceId: string, visitorId?: string): Promise<AppRecorder> {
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
  /** Whether the call's sound is in this recording, so that losing it is told apart from never having it. */
  let shared = false;
  /** Whether the microphone is somebody else's. That line stays up until it is back, whatever the clips do. */
  let taken = false;
  let quietMs = 0;
  /** Not while paused or ending: the page keeps the last line as why an empty meeting is empty. */
  let listening = false;
  /** The line about words that is up, so it can be taken down once it stops being true. */
  let said: string | null = null;
  function sayOfWords(message: string) {
    if (!listening || taken || said === message) return;
    said = message;
    report({ recoverable: true, message });
  }
  function takeDown() {
    if (said === null) return;
    report({ recoverable: true, kind: "capture-back", message: said });
    said = null;
  }
  function hush() {
    listening = false;
    quietMs = 0;
    takeDown();
  }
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
      if (!result.segments.length) {
        quietMs += chunk.endMs - chunk.startMs;
        if (quietMs >= QUIET_MS && options?.sessionId === chunk.recordingId) sayOfWords(NO_SPEECH);
      }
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
      if (issue === "shared") { shared = true; noteCallAudioShare(true); return; }
      if (issue === "back") {
        taken = false;
        report({ recoverable: true, kind: "capture-back", message: INTERRUPTED });
        return;
      }
      if (issue === "background") {
        report({ recoverable: true, kind: "background-unavailable", message: IOS_BACKGROUND_UNAVAILABLE });
      } else if (issue === "unshared") {
        // A share that ended was given, so it says nothing about what this browser will give next time.
        const ended = shared;
        shared = false;
        if (!ended && service.capabilities.systemAudioNeedsPicker) noteCallAudioShare(false);
        report({ recoverable: true, kind: "call-audio-missing", message: ended ? SYSTEM_AUDIO_ENDED : SYSTEM_AUDIO_UNSHARED });
      } else {
        // The Mac's own notices come through here too, and nothing says when those are over.
        if (message === undefined) taken = true;
        said = null;
        report({ recoverable: true, message: message ?? INTERRUPTED });
      }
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
      // Only a browser keeps its own audio and may have no recorder: a phone always has one, and the Mac keeps its own.
      unavailableReason: audio ? null : caps.retainAudio ? BROWSER_CANNOT : MIC_LOST },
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
      shared = taken = false;
      quietMs = 0;
      said = null;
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
        hush();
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
      listening = !withdrawn;
      if (skipped) report({ recoverable: true, kind: "call-audio-skipped", message: callAudioSkipped(browserName()) });
      else if (!wants && caps.systemAudioNeedsPicker) report({ recoverable: true, kind: "call-audio-room", message: CALL_AUDIO_ROOM });
      detach = take.subscribe(event => {
        if (event.type === "partial" && scope.isCurrent() && state === "recording") {
          publishPreview(event.recordingId, event.text);
        }
        // A quiet clip is saved too, with no words in it.
        if (event.type === "saved") {
          if (event.segments.length) quietMs = 0;
          if (event.segments.length || said === NOT_YET) takeDown();
        }
        if (event.type !== "warning") return;
        const lost = event.reason === "input-lost";
        if (lost && take) {
          // A shared tab can outlive the microphone. Keep the indicator up until
          // both sources have been stopped, even when the last write fails.
          const closing = take;
          hush();
          const stopped = () => {
            if (take === closing && state !== "stopped") report({ recoverable: false, message: MIC_LOST });
          };
          void closing.stop().then(stopped, () => { held = 1; stopped(); });
          return;
        }
        // Without the cloud, or in the signed-out demo, nothing sends it later.
        if (event.reason === "model" && cloud && !visitor) { sayOfWords(NOT_YET); return; }
        said = null;
        report({ recoverable: true, message: event.reason !== "storage" ? NO_TRANSCRIBER : Platform.OS === "web" ? TAB_ONLY : PHONE_ONLY });
      });
    },
    async pause() {
      if (!take || state !== "recording") return;
      const before = listening;
      hush();
      try { await take.pause(); } catch (error) { listening = before; throw error; }
      state = "paused";
      publishPreview(take.id, "");
    },
    async resume() { if (take && state === "paused") { await take.resume(); state = "recording"; listening = true; } },
    async stop() {
      if (opening) {
        opening.cancelled = true;
        state = "stopped";
        return;
      }
      if (!take || state === "stopped") return;
      hush();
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
