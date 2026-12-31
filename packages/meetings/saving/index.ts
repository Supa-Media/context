/** How a meeting is kept on a device, and what is still owed before its note is safe. Pure rules: nothing here sends or stores. */
export { resendable, settledAs, parseCheckpoint, type MeetingCheckpoint, type CheckpointAttempt } from "./checkpoint";
export { parseContinuation, type MeetingContinuation } from "./continuation";
export { parseDestination, type MeetingDestination } from "./destination";
export { newMeetingId, type RandomBytes } from "./ids";
export { meetingKey, destinationKey, parseMeetingKey, meetingKeys, meetingKeysForWorkspace, type ParsedMeetingKey } from "./keys";
export { meetingLanding, landingKey, rejectionNotice, FOLDER_REJECTED_NOTICE, meetingNeedsAttention, strandedMeetings, unacknowledgedStranded, type MeetingLanding } from "./landing";
export { QUEUED_ON_THIS_MACHINE, MEETING_RECORD_VERSION, emptyAck, metadataFingerprint, pendingSteps, isSynced, notesOnlyOnDevice, ackStep, classifySyncFailure, MAX_SYNC_ATTEMPTS, markSyncFailed, markSyncRejected, retrySync, reopenFinalize, parseRecord, type MetadataFingerprint, type MeetingAck, type MeetingRecord, type SyncStep, type SyncOutcome } from "./record";
export { MEETING_WRITE_SENTENCES } from "./sentences";
export { hasNothingCaptured, isLive } from "./state";
export { wouldBeLost, unsavedMeetings, type StoredMeetings } from "./unsaved";
export { meetingsWaiting, type MeetingsWaiting } from "./waiting";
