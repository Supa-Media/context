/** Moved to the Meetings package (`packages/meetings/saving/record.ts`). */
export { QUEUED_ON_THIS_MACHINE, MEETING_RECORD_VERSION, emptyAck, metadataFingerprint, pendingSteps, isSynced, notesOnlyOnDevice, ackStep, classifySyncFailure, MAX_SYNC_ATTEMPTS, markSyncFailed, markSyncRejected, retrySync, standingRefusal, reopenFinalize, parseRecord, parseContinuation } from "./protocol";
export type { MetadataFingerprint, MeetingAck, MeetingRecord, SyncStep, SyncOutcome, MeetingContinuation } from "./protocol";
