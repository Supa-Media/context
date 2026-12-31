import { meetingKeys, parseMeetingKey } from "./keys";
import { notesOnlyOnDevice, parseRecord, type MeetingRecord } from "./record";
import { hasNothingCaptured, isLive } from "./state";

/** What this needs of the device's storage: the names in it, and one value. */
export interface StoredMeetings {
  keys(): Promise<readonly string[]>;
  get(key: string): Promise<string | null>;
}

/**
 * Which meetings on this device signing out would really lose.
 *
 * `isSynced` is not this question. It asks whether any request is still owed,
 * and a finished meeting whose note is in the bucket can owe one about its
 * title for good; a warning that counted those would be crying wolf. This asks
 * what a person would miss: words that are in no note and in nobody's queue.
 */
export function wouldBeLost(record: MeetingRecord): boolean {
  const { session, acked } = record;
  if (record.leftOver !== undefined || record.rejection?.code === "EDITED_COPY" || isLive(session.state)) return true;
  if (hasNothingCaptured(session)) return false;
  const held = new Set(acked.segmentIds);
  const unsent = session.transcript.some((segment) => !held.has(segment.id));
  if (session.state === "complete") return unsent || notesOnlyOnDevice(record);
  // The Mac app has this one in its own queue, which signing out leaves alone.
  if (record.handedOver === true) return false;
  return !acked.finalized || unsent || session.notes !== (acked.notes ?? "");
}

/**
 * The ids of the meetings that would be lost, in every workspace, each once.
 *
 * `held` is what the open app has in memory, which is newer than the store by
 * up to a second of typing, so it wins over the stored copy of the same
 * meeting. A record this build cannot read counts: signing out deletes it, and
 * nobody can say that it was saved.
 */
export async function unsavedMeetings(
  store: StoredMeetings,
  held: readonly MeetingRecord[],
): Promise<Set<string>> {
  const unsaved = new Set<string>();
  const known = new Set<string>();
  for (const record of held) {
    known.add(record.session.id);
    if (wouldBeLost(record)) unsaved.add(record.session.id);
  }
  let keys: string[];
  try {
    keys = meetingKeys(await store.keys());
  } catch {
    // What the app holds in memory is still true when the store cannot be listed.
    return unsaved;
  }
  for (const key of keys) {
    const parsed = parseMeetingKey(key);
    if (parsed === null || known.has(parsed.meetingId)) continue;
    let raw: string | null;
    try {
      raw = await store.get(key);
    } catch {
      unsaved.add(parsed.meetingId);
      continue;
    }
    if (raw === null) continue;
    const record = parseRecord(raw, parsed.workspaceId);
    if (record === null || wouldBeLost(record)) unsaved.add(parsed.meetingId);
  }
  return unsaved;
}
