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
import type { MeetingRecord } from "../record";
import { recordings } from "../recordings";
import type { MeetingsControllerShape } from "./shape";

const busy = new WeakSet<object>();

const wordsOf = ({ session: { notes, transcript, flags } }: MeetingRecord) => JSON.stringify([notes, transcript, flags]);
const sameWords = (one: MeetingRecord, other: MeetingRecord) => wordsOf(one) === wordsOf(other);

const ASK_AGAIN_MS = 5 * 60_000;
const asked = new WeakMap<object, number>();
/** Refused while a run was already going, which may have been keeping what this needs. */
const refusedMeanwhile = new WeakSet<object>();

/** The browser refused to write a meeting down: see whether finished ones can make room for it. */
export function roomWasRefused(owner: MeetingsControllerShape): void {
  if (busy.has(owner)) return void refusedMeanwhile.add(owner);
  const now = Date.now();
  if (now - (asked.get(owner) ?? -Infinity) < ASK_AGAIN_MS) return;
  asked.set(owner, now);
  void letFinishedGo(owner, true);
}

export async function letFinishedGo(owner: MeetingsControllerShape, refused = false): Promise<void> {
  const { config, held, epoch } = owner;
  const rules = config?.letsGo;
  const holds = config?.gateway.holds;
  if (!config || !rules || !holds || busy.has(owner)) return;
  const current = () => owner.held === held && owner.epoch === epoch && epoch === currentTypingEpoch() && !owner.offlineNow;
  // A refused write is surer than any count of what is there: browsers don't agree on how much fits.
  const full = refused || rules.full();
  const clock = () => config.now?.() ?? Date.now();

  /** Everything but the note, asked of what is stored now. Answers the stored record, or `null` to keep it. */
  const ready = async (id: string): Promise<{ raw: string; stored: MeetingRecord } | null> => {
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
    const all = [...records, ...owner.snapshot.records];
    return mayLetGo(stored, all, clock(), full) && mayLetGo(mine, all, clock(), full) ? { raw, stored } : null;
  };

  busy.add(owner);
  try {
    // A recorder that can't say what sound it keeps throws, and every meeting stays.
    await recordings.unsent.restore(await recordings.tabs.elsewhere());
    const due = owner.snapshot.records
      .filter((record) => mayLetGo(record, owner.snapshot.records, clock(), full))
      .sort((a, b) => Date.parse(a.session.endedAt!) - Date.parse(b.session.endedAt!));
    for (const record of due) {
      const { id, notePath } = record.session;
      if (!current()) return;
      try {
        const before = await ready(id);
        if (before === null) continue;
        // What is stored and what is held can differ: another tab may have heard a late clip. The note says both, or it stays.
        const { stored } = before;
        const told = [stored.session, ...(sameWords(stored, record) ? [] : [record.session])];
        let all = true;
        for (const session of told) all = all && (await holds.call(config.gateway, record.destination, session, notePath!));
        if (!all) continue;
        if ((await ready(id))?.raw !== before.raw || !current() || owner.find(id) !== record) continue;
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
    if (refusedMeanwhile.delete(owner)) roomWasRefused(owner);
  }
}
