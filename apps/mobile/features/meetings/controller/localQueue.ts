import { getDesktopBridge } from "@context/desktop-bridge";
import { currentTypingEpoch } from "../../offline/epoch";
import type { MeetingRecord } from "../record";
import { acceptsTranscript, hasNothingCaptured } from "../session";
import type { MeetingsControllerShape } from "./shape";
import { DEFAULT_EMPTY_REASON } from "./types";

export async function discardLocalQueue(key: string) {
  const bridge = getDesktopBridge();
  if (!bridge?.recordingQueue || !/^rec_[a-f0-9]{32}$/.test(key)) throw Error("Recording unavailable");
  await bridge.recordingQueue(key, "discard");
}

// Only the account-scoped local journal carries the native handle. Never use
// the synced meeting id to request a transcript from another renderer.
export async function replayLocalQueue(controller: MeetingsControllerShape, record: MeetingRecord) {
  const config = controller.config;
  const { localQueue: key, session: { id } } = record;
  const bridge = getDesktopBridge();
  if (!config || !key || !/^rec_[a-f0-9]{32}$/.test(key) || !bridge?.recordingQueue ||
      !config.store.durable || config.visitor) throw Error("Local recording unavailable");
  function current() {
    const target = controller.find(id);
    if (!config || controller.config !== config || controller.epoch !== currentTypingEpoch() ||
        target?.workspaceId !== config.workspaceId || target?.localQueue !== key ||
        !target || !acceptsTranscript(target.session.state)) throw Error("Meeting changed");
    return target;
  }
  for (;;) {
    current();
    const row = await bridge.recordingQueue(key, "next");
    const target = current();
    if (row === null) {
      controller.put({ ...target, localQueue: undefined }, { immediate: true });
      if (target.session.state === "finalizing" && hasNothingCaptured(target.session)) {
        controller.apply(id, { type: "empty", at: controller.nowIso(), reason: DEFAULT_EMPTY_REASON });
      }
      return;
    }
    const suffix = row.id.slice(key.length);
    if (!row.id.startsWith(key) || !/^-(mic|system)-\d+-s000$/.test(suffix) ||
        typeof row.text !== "string") throw Error("Unexpected local recording");
    const chunk = id + suffix.slice(0, -5);
    if (!target.savedChunks?.includes(chunk) && row.text.trim()) {
      const segment = { ...row, id: id + suffix };
      controller.apply(id, { type: "segments", segments: [segment] });
      if (!current().session.transcript.some(item => item.id === segment.id && item.text === row.text)) {
        throw Error("Transcript not accepted");
      }
    }
    await controller.persistNow(id, chunk);
    current();
    await bridge.recordingQueue(key, "confirm", row.id.slice(0, -5));
  }
}
