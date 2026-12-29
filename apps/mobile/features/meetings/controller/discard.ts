import type { MeetingRecord } from "../record";
import { discardLocalQueue } from "./localQueue";
import { currentTypingEpoch } from "../../offline/epoch";
import { forgetMeetingAudio } from "../capture";
import { forgetMeeting, saveMeeting } from "../local";
import { releaseRecordingLease } from "../recordingLease";
import { applyMeetingEvent, isLive } from "../session";
import type { MeetingsControllerShape } from "./shape";

/** Commit the discard decision before any destructive cleanup. Keep a failed
 * cleanup retryable, without treating it as a recording after a restart. */
export async function discardRecording(owner: MeetingsControllerShape, id: string): Promise<void> {
  const config = owner.require();
  const store = owner.journalStores.get(id) ?? config.store;
  const record = owner.find(id);
  const generation = owner.held;
  // A same-workspace remount replaces the config object but keeps the recorder.
  const current = () => owner.held === generation && owner.config?.workspaceId === config.workspaceId &&
    owner.epoch === currentTypingEpoch() && !!owner.find(id);
  if (!record || !current() || owner.discards.has(id)) return;
  const live = owner.snapshot.live?.session.id === id;
  owner.discards.add(id);
  owner.cancelPersist(id);
  try {
    const pending = removalMarker(record, config.now?.() ?? Date.now());
    owner.pendingRemoval.set(id, { record: pending, store, epoch: owner.epoch, account: store.filed?.account() });
    // Stop immediately, independently of a delayed or failed journal write.
    owner.projections.delete(id);
    if (live) {
      owner.detachRecorder();
      owner.activity.end(id);
    }
    const stopping = live && !record.typedOnly ? config.recorder.stop().catch(() => {}) : Promise.resolve();
    if (live) {
      owner.stoppingDiscard = stopping;
      void stopping.then(() => {
        if (owner.stoppingDiscard === stopping) owner.stoppingDiscard = null;
      });
    }
    const writing = saveMeeting(store, pending, owner.epoch).catch(() => null);
    owner.set({ ...owner.snapshot, records: owner.snapshot.records.map(r => r.session.id === id ? pending : r),
      live: live ? null : owner.snapshot.live });
    const [result] = await Promise.all([writing, stopping]);
    if (!current()) {
      if (result && (!store.durable || result.persisted)) releaseRecordingLease(id);
      return;
    }
    if (!result || (store.durable && !result.persisted)) {
      owner.set({ ...owner.snapshot, captureError: "Could not save the discard request. Try again before closing." });
      return;
    }
    releaseRecordingLease(id);
    owner.activityControlTokens.delete(id);
    if (record.localQueue) await discardLocalQueue(record.localQueue);
    if (!current()) return;
    if (config.visitor) await config.recorder.forgetVisitorAudio?.(id);
    else await forgetMeetingAudio(id);
    if (!current()) return;
    await forgetMeeting(store, config.workspaceId, id);
    owner.pendingRemoval.delete(id);
    owner.removalIds.delete(id);
    if (!current()) return;
    owner.journalStores.delete(id);
    const records = owner.snapshot.records.filter(r => r.session.id !== id);
    owner.set({ ...owner.snapshot, records, live: records.find(r => isLive(r.session.state)) ?? null });
  } catch {
    if (current()) owner.set({ ...owner.snapshot, captureError: "Could not remove the recording. Try again." });
  } finally {
    owner.discards.delete(id);
  }
}

export function removalMarker(record: MeetingRecord, now: number): MeetingRecord {
  const stopped = record.discarding ? record : applyMeetingEvent(record, {
    type: "fail", at: new Date(now).toISOString(),
    reason: "Removal pending. Try Discard again.",
  });
  // Keep a small retry marker even when there is no space for another
  // transcript. Preserve recovery handles, never the discarded words.
  return { ...record, ...stopped, discarding: true as const,
    session: { ...stopped.session, title: "Removal pending", notes: "", transcript: [], flags: [], attendees: [] },
    checkpoint: undefined, acked: { metadata: null, segmentIds: [], notes: null, finalized: false } };
}
