// The bundler resolves the native driver before packaging. The web module
// checks for a validated shell bridge before attempting browser capture.
import { connect } from "./recordingPlatform";
import type { RecordingSDK, TranscriptSegment, AudioChunk } from "@context/recordings";
import type { RecordingScope } from "@context/recordings/storage";

export type { RecordingScope };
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
  const service = await connect({ ...scope, isCurrent: current });
  if (!current()) throw Error("Recording scope changed");
  return service;
}
export { createDictation, type DictationEngine, type DictationOptions, type DictationHandlers } from "./dictation";
