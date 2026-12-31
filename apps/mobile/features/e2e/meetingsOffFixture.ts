import type { AppsWaiting } from "../console/plugins/appsWaiting";
import type { ConsoleData } from "../console/types";
import { sayMeetingsOff } from "../meetings/switchedOff";
import { memoryStore } from "../offline/memory";
import type { MeetingsController } from "../meetings/controller";
import { useWaitingOver } from "../meetings/host/useMeetingsWaiting";
import { emptyAck, type MeetingRecord, type MeetingsApp } from "../meetings/protocol";

/**
 * Settings with Meetings off, over a made-up device: `screen=settings&at=workspaceApps&state=<one of these>`. The words
 * and the buttons are the real ones; nothing is sent. "Send now" fails, and in `-sending` it never answers.
 */
const STATES: Record<string, { records: MeetingRecord[]; kept?: string[]; hangs?: boolean; member?: boolean; own?: boolean }> = {
  "meetings-off": { records: [] },
  "meetings-off-unfinished": { records: [record("m1", "finalizing")] },
  "meetings-off-sending": { records: [record("m1", "finalizing")], hangs: true },
  "meetings-off-both": { records: [record("m1", "finalizing")], kept: ["m1"] },
  "meetings-off-member": { records: [record("m1", "finalizing")], member: true },
  // A shared workspace has it on, and the person's own, where meetings are filed, has it off.
  "meetings-off-own": { records: [], own: true },
  "meetings-off-sound": { records: [record("m2", "complete")], kept: ["m2"] },
  "meetings-off-note-left": { records: [record("m3", "complete", { discarding: true, removal: {} as never })] },
  "meetings-off-removing": { records: [record("m3", "complete", { discarding: true })] },
  "meetings-off-all": { records: [record("m1", "finalizing"), record("m2", "complete"), record("m3", "complete", { discarding: true }), record("m4", "finalizing")], kept: ["m2"] },
};

function record(id: string, state: "finalizing" | "complete", over: Partial<MeetingRecord> = {}): MeetingRecord {
  const saved = state === "complete";
  return {
    version: 1,
    workspaceId: "ws_fixture",
    session: { id, title: "Harbor planning", state, notes: "", transcript: [{ id: "s1", text: "Paint the hull first.", startMs: 0, endMs: 900, isFinal: true }], notePath: saved ? "meetings/2026/harbor-planning.md" : null },
    acked: saved ? { ...emptyAck(), segmentIds: ["s1"], finalized: true } : emptyAck(),
    destination: null,
    runningSince: null,
    updatedAt: 0,
    attempts: 0,
    ...(saved ? {} : { rejection: { code: "forbidden", message: "", noticedAt: 0 } }),
    ...over,
  } as unknown as MeetingRecord;
}

export function meetingsOffFixture(state: string | undefined, data: ConsoleData): { data: ConsoleData; waiting: AppsWaiting } | null {
  const made = state === undefined || !Object.hasOwn(STATES, state) ? undefined : STATES[state];
  if (made === undefined || data.contextPlugins.state !== "ready") return null;
  const snapshot = { records: made.records, audio: Object.fromEntries((made.kept ?? []).map((id) => [id, { kept: 3 }])), syncing: false, live: null };
  const answer = () => (made.hangs === true ? new Promise<never>(() => {}) : new Promise<void>((resolve) => setTimeout(resolve, 50)));
  const controller = { subscribe: () => () => {}, getSnapshot: () => snapshot, drainAudio: answer, sync: answer } as unknown as MeetingsController;
  const app = { actions: { retry: answer, discard: async () => ({ ok: false, why: "failed" }) } } as unknown as MeetingsApp;
  if (made.own === true) sayMeetingsOff("ws_own", "own", memoryStore);
  const plugins = made.own === true ? data.contextPlugins.plugins : data.contextPlugins.plugins.map((plugin) => (plugin.id === "context-app-meetings" ? { ...plugin, enabled: false } : plugin));
  const useWaiting: AppsWaiting[string] = (here) => useWaitingOver(controller, app, here);
  return {
    data: { ...data, contextPlugins: { ...data.contextPlugins, plugins, ...(made.member === true ? { canManage: false, actions: undefined } : {}) } },
    waiting: { "context-app-meetings": useWaiting },
  };
}
