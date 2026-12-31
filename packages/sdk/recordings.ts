// The bundler resolves the native driver before packaging. The web module
// checks for a validated shell bridge before attempting browser capture.
import { connect } from "./recordingPlatform";
import type { RecordingSDK, TranscriptSegment, AudioChunk } from "@context/recordings";
import type { RecordingScope } from "@context/recordings/storage";

export type { RecordingScope };
export { isMicrophoneRefused } from "@context/recordings/microphone";
export type { Recording, RecordingSession, RecordingOptions, RecordingEvent, TranscriptSegment } from "@context/recordings";

export interface Recordings extends RecordingSDK {
  readonly capabilities: {
    microphone: boolean;
    systemAudio: boolean;
    systemAudioNeedsPicker: boolean;
    localSpeech: boolean;
    retainAudio: boolean;
  };
  transcript(recordingId: string): Promise<readonly TranscriptSegment[]>;
  readBase64(chunk: Pick<AudioChunk, "recordingId" | "source" | "sequence">): Promise<string>;
}

export async function createRecordings(scope: RecordingScope): Promise<Recordings> {
  if (!scope.ownerId?.trim() || !scope.workspaceId?.trim() || !scope.isCurrent()) {
    throw Error("Recording scope required");
  }
  const { ownerId, workspaceId } = scope;
  const current = () => scope.ownerId === ownerId && scope.workspaceId === workspaceId && scope.isCurrent();
  const normalized = (db: number | null) => db == null || !Number.isFinite(db)
    ? null : Math.min(1, Math.max(0, 1 + db / 60));
  const service = await connect({ ...scope, isCurrent: current,
    ...(scope.onIntensity && { onLevel(mic: number | null, system: number | null, atMs: number) {
      if (!current()) return;
      try { scope.onIntensity?.({ mic: normalized(mic), system: normalized(system), atMs }); }
      catch { /* A meter cannot interrupt recording. */ }
      scope.onLevel?.(mic, system, atMs);
    } }),
  });
  if (!current()) throw Error("Recording scope changed");
  return service;
}
export { createDictation, type DictationEngine, type DictationOptions, type DictationHandlers } from "./dictation";
export type {
  AppRecorder, AppRecordings, CaptureOptions, Loudness, RecorderCapability, RecorderError, RecorderState, SpokenSegment,
  TranscribesAt, UnsentCount, UnsentDelivery, UnsentReport,
} from "./appRecordings";
