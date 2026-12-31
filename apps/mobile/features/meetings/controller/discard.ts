import type { MeetingRecord } from "../record";
import { writerFor } from "../sync";
import type { MeetingsGateway } from "../gateway";
import { discardLocalQueue } from "./localQueue";
import { currentTypingEpoch } from "../../offline/epoch";
import { forgetMeeting, saveMeeting } from "../local";
import { recordings } from "../recordings";
import { applyMeetingEvent, isLive } from "../session";
import type { MeetingsControllerShape } from "./shape";

/** Commit the discard decision before any destructive cleanup. Keep a failed
 * cleanup retryable, without treating it as a recording after a restart. */
export async function discardRecording(owner: MeetingsControllerShape, id: string, asked: "asked" | "again" = "asked"): Promise<void> {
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
      if (result && (!store.durable || result.persisted)) recordings.tabs.release(id);
      return;
    }
    if (!result || (store.durable && !result.persisted)) {
      owner.set({ ...owner.snapshot, captureError: "Could not save the discard request. Try again before closing." });
      return;
    }
    recordings.tabs.release(id);
    owner.activityControlTokens.delete(id);
    if (record.localQueue) await discardLocalQueue(record.localQueue);
    if (!current()) return;
    if (config.visitor) await config.recorder.forgetVisitorAudio?.(id);
    else await recordings.unsent.forget(id, "the person confirmed the discard");
    if (!current()) return;
    const left = await trashSavedNote(owner, record, pending, config.gateway);
    if (!current()) return;
    // The person was told that it stays, and pressed again: there is nothing more to do for it here.
    if (left !== null && !(left === "stays" && record.removal === "stays" && asked === "asked")) {
      const marked: MeetingRecord = { ...pending, removal: left };
      owner.pendingRemoval.set(id, { ...owner.pendingRemoval.get(id)!, record: marked });
      await saveMeeting(store, marked, owner.epoch).catch(() => null);
      if (!current()) return;
      owner.set({ ...owner.snapshot, records: owner.snapshot.records.map(r => r.session.id === id ? marked : r) });
      if (left === "waits") finishRemovalsLater(owner);
      return;
    }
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

const AGAIN_AFTER_MS = 30_000;
const AGAIN_AT_MOST_MS = 10 * 60_000;
/** How long a save nobody answered may still land. Its request is given up on well before this. */
const MAY_STILL_LAND_MS = 60_000;
const WAITS_AT_MOST_MS = 24 * 60 * 60_000;

/** Ask once more for every discard that is waiting on its note. Each keeps its own answer. */
export async function finishRemovals(owner: MeetingsControllerShape): Promise<void> {
  if (owner.removalTimer !== null) clearTimeout(owner.removalTimer);
  owner.removalTimer = null;
  const { held } = owner;
  for (const { discarding, removal, session } of owner.snapshot.records) {
    // Signed out, or on another workspace, while the last one was asked for.
    if (held !== owner.held) return;
    if (discarding && removal === "waits") await discardRecording(owner, session.id, "again");
  }
}

function finishRemovalsLater(owner: MeetingsControllerShape): void {
  // Offline, the connection coming back asks (`setOffline`).
  if (owner.removalTimer !== null || owner.offlineNow) return;
  const wait = Math.min(AGAIN_AFTER_MS * 2 ** owner.removalTries, AGAIN_AT_MOST_MS);
  owner.removalTries += 1;
  owner.removalTimer = setTimeout(() => void finishRemovals(owner), wait);
}

/**
 * The note saved while the meeting recorded goes to the trash with it, where it can be restored (Dev2, 2026-12-31).
 *
 * Last, once the words and the sound are off this device, so an unreachable workspace holds up only this. The marker
 * keeps the note's path, and `finishRemovals` asks again. Answers what is left to do, `null` for nothing.
 */
async function trashSavedNote(owner: MeetingsControllerShape, record: MeetingRecord, pending: MeetingRecord, gateway: MeetingsGateway): Promise<"waits" | "stays" | null> {
  const writer = writerFor(gateway, record);
  if (pending.checkpoint === undefined || writer.trashSaved === undefined) return null;
  // A save already sent could still land, and make the note again after it was moved.
  const answered = record.checkpoint?.trying !== undefined && owner.draining !== null;
  if (answered) await owner.draining?.catch(() => {});
  const clock = owner.config?.now?.() ?? Date.now();
  try {
    const now = await writer.trashSaved(record.destination, record.session.id, pending.checkpoint.path);
    if (now === "stays") return "stays";
    return now === "gone" && !answered && clock - (pending.unansweredAt ?? -Infinity) < MAY_STILL_LAND_MS ? "waits" : null;
  } catch {
    // A workspace that is gone never answers, so a day of asking ends with the person told, and able to let it go.
    return !owner.offlineNow && clock - pending.updatedAt > WAITS_AT_MOST_MS ? "stays" : "waits";
  }
}

/**
 * Where the note is that a meeting still recording was saved into, and nothing of what it says.
 *
 * Only a recording's: one that has ended has a note the person was told is kept, wherever else it is deleted from. A
 * part added to an earlier note is never saved while it records, and that note is not this discard's.
 */
function savedNote({ checkpoint, continues, discarding, session }: MeetingRecord): MeetingRecord["checkpoint"] {
  if (checkpoint === undefined || continues !== undefined || !(discarding || isLive(session.state))) return undefined;
  return { path: checkpoint.path, title: "" };
}

export function removalMarker(record: MeetingRecord, now: number): MeetingRecord {
  const stopped = record.discarding ? record : applyMeetingEvent(record, {
    type: "fail", at: new Date(now).toISOString(),
    reason: "Removal pending. Try Discard again.",
  });
  // Keep a small retry marker even when there is no space for another
  // transcript. Preserve recovery handles, never the discarded words.
  const { trying } = record.checkpoint ?? {};
  return { ...record, ...stopped, discarding: true as const,
    ...(trying !== undefined && trying.etag === undefined ? { unansweredAt: now } : {}),
    session: { ...stopped.session, title: "Removal pending", notes: "", transcript: [], flags: [], attendees: [] },
    checkpoint: savedNote(record), acked: { metadata: null, segmentIds: [], notes: null, finalized: false } };
}
