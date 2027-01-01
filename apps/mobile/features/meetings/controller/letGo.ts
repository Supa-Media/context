/**
 * A browser lets a finished meeting go once its note is confirmed to hold it (Dev2, 2026-12-31: "make sure that future
 * peoples storage doesnt fill up"). A browser has five megabytes for everything; twenty meetings took a quarter.
 *
 * Only this device's record goes. The note is read and never changed, and nothing here is a discard, which would move
 * the note to the trash. Whatever can't be told keeps the meeting: no answer, another tab, a record that changed.
 */
import { currentTypingEpoch } from "../../offline/epoch";
import { meetingKey } from "../keys";
import { forgetMeeting, loadMeetings } from "../local";
import { mayLetGo } from "../protocol";
import { recordings } from "../recordings";
import type { MeetingsControllerShape } from "./shape";

const busy = new WeakSet<object>();

const ASK_AGAIN_MS = 5 * 60_000;
const asked = new WeakMap<object, number>();

/** The browser refused to write a meeting down: see whether finished ones can make room for it. */
export function roomWasRefused(owner: MeetingsControllerShape): void {
  const now = Date.now();
  if (now - (asked.get(owner) ?? -Infinity) < ASK_AGAIN_MS) return;
  asked.set(owner, now);
  void letFinishedGo(owner);
}

export async function letFinishedGo(owner: MeetingsControllerShape): Promise<void> {
  const { config, held, epoch } = owner;
  const rules = config?.letsGo;
  const holds = config?.gateway.holds;
  if (!config || !rules || !holds || busy.has(owner)) return;
  const current = () => owner.held === held && owner.epoch === epoch && epoch === currentTypingEpoch() && !owner.offlineNow;
  const clock = () => config.now?.() ?? Date.now();

  /** Everything but the note, asked of what is stored now. Answers the stored record, or `null` to keep it. */
  const ready = async (id: string): Promise<string | null> => {
    const store = owner.journalStores.get(id) ?? config.store;
    const key = meetingKey(config.workspaceId, id);
    // In this tab's memory it takes no room, and may be the only one.
    if (!store.durable || store.transient?.(key)) return null;
    if ((await recordings.tabs.elsewhere([id])).has(id)) return null;
    // Another tab's recording can be a later part of this one, so the store is asked and not only what is held here.
    const { records, unreadable } = await loadMeetings(store, config.workspaceId);
    if (unreadable > 0 || recordings.unsent.counts(config.recorder)[id] !== undefined) return null;
    const raw = await (store.getOrThrow ?? store.get)(key);
    const stored = records.find(({ session }) => session.id === id);
    const mine = owner.find(id);
    if (raw === null || !stored || !mine || owner.discards.has(id) || owner.persistTimers.has(id)) return null;
    const full = rules.full();
    const all = [...records, ...owner.snapshot.records];
    return mayLetGo(stored, all, clock(), full) && mayLetGo(mine, all, clock(), full) ? raw : null;
  };

  busy.add(owner);
  try {
    // A recorder that can't say what sound it keeps throws, and every meeting stays.
    await recordings.unsent.restore(await recordings.tabs.elsewhere());
    const due = owner.snapshot.records
      .filter((record) => mayLetGo(record, owner.snapshot.records, clock(), rules.full()))
      .sort((a, b) => Date.parse(a.session.endedAt!) - Date.parse(b.session.endedAt!));
    for (const record of due) {
      const { id, notePath } = record.session;
      if (!current()) return;
      try {
        const before = await ready(id);
        if (before === null || !(await holds.call(config.gateway, record.destination, id, notePath!))) continue;
        if ((await ready(id)) !== before || !current() || owner.find(id) !== record) continue;
        await forgetMeeting(owner.journalStores.get(id) ?? config.store, config.workspaceId, id);
      } catch {
        continue;
      }
      if (!current()) return;
      // Changed while it went: what is held here is written down again.
      if (owner.find(id) !== record) {
        owner.flush(id);
        continue;
      }
      owner.journalStores.delete(id);
      owner.projections.delete(id);
      owner.set({ ...owner.snapshot, records: owner.snapshot.records.filter(({ session }) => session.id !== id) });
    }
  } catch {
    console.warn("meeting_let_go_unavailable");
  } finally {
    busy.delete(owner);
  }
}
