/**
 * Recording as Context's own service: whose audio it is, whether it may go to the cloud, sending it, and what is
 * still waiting on this device. Meetings, dictation, Settings and sign-out all come here, and none of them needs
 * another. The recorders themselves are `@context/sdk/recordings`.
 *
 * What can read a chunk's bytes back (the spool, `setTranscriber`) is not on this list. `recordingsHost.test.ts`
 * holds that, and that nothing here depends on the Meetings screens.
 */
export {
  cloudTranscriptionAllowed,
  onTranscriptionConsentChange,
  setTranscriptionClient,
  setTranscriptionConsent,
  allowTranscriptionHere,
  transcriptionWithdrawalConfirmed,
  withdrawTranscriptionHere,
  type ChunkTranscriber,
  type TranscribesAt,
  type TranscribeChunkArgs,
} from "./transcriber";
/*
  The spool, as far as anything above `capture/` may see it: how much is
  waiting, a drain that hands back *words*, and the two ways a person can make
  it go away. The spool itself — which can read a chunk's bytes — stays behind
  this door with `setTranscriber`, for the same reason. `spool.ts` has the rest.
*/
export { setCaptureOffline } from "./connectivity";
export { onSpoolChange as onSpooledAudioChange } from "@context/recordings/spoolShared";
export {
  drainSpooledAudio,
  restoreSpooledAudio,
  forgetMeetingAudio,
  forgetSpooledAudio,
  moveSpooledAudio,
  spooledAudioCounts,
  type SpoolDrainDeps,
  type SpoolDrainReport,
  type SpooledAudioCounts,
} from "./spoolDrain";

export { canRecognizeOffline } from "./localSpeech";
export { microphoneInUse, setMicrophoneInUse, useMicrophoneInUse } from "./microphoneInUse";
export { previewWords, useMeetingPreview } from "./preview";
export { onRecorderLevel, onRecorderSplit, publishRecorderSplit, useAudioLevel, useSplitAudioLevel, type SplitLevel } from "./level";
export { holdRecordingLease, recordingElsewhere, releaseRecordingLease } from "./recordingLease";
