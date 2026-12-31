import type { MeetingsController, MeetingsSnapshot } from "./controller";
import type { MeetingsApp } from "./protocol";
import { meetingsWaiting } from "./protocol";
import type { MeetingRecord } from "./record";
import { isLive } from "./session";

/** Which meetings something is still waiting for, for the place Meetings was turned off. Each is in one list. */
export interface LeftWaiting {
  /** Not fully saved. Asking again may finish them. */
  unsaved: string[];
  /** Saved, with words or sound that are only on this device and that asking again can't add. */
  onlyHere: string[];
  /** Deleted by the person, and not off this device yet. */
  removing: string[];
}

/** Whether a meeting bound for this workspace belongs to the page that is open. `null` was bound for none by name. */
export type Here = (workspace: string | null) => boolean;

/**
 * One device keeps every workspace's meetings together, and the switch is one workspace's. So only the meetings bound
 * for `here` are named, sent or deleted there.
 */
export function leftWaiting({ records, audio }: Pick<MeetingsSnapshot, "records" | "audio">, here: Here): LeftWaiting {
  const { working, stuck, onlyHere } = meetingsWaiting(records);
  const retryable = new Set([...working, ...stuck]);
  const rest = new Set(onlyHere);
  const left: LeftWaiting = { unsaved: [], onlyHere: [], removing: [] };
  for (const record of records) {
    const { id, state } = record.session;
    if (!here(record.destination?.contextSlug ?? null)) continue;
    if (record.discarding) left.removing.push(id);
    // One being recorded says so itself.
    else if (isLive(state)) continue;
    else if (retryable.has(id)) left.unsaved.push(id);
    // A finished note takes no more words from sound, so sending it again can't help.
    else if (rest.has(id) || (audio[id]?.kept ?? 0) > 0) left[state === "complete" ? "onlyHere" : "unsaved"].push(id);
  }
  return left;
}

const GIVE_UP_AFTER_MS = 30_000;

/** Until saving is not busy. A drain asked for while one runs is answered at once, before anything was saved. */
function idle(controller: MeetingsController): Promise<void> {
  if (!controller.getSnapshot().syncing) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(late);
      stop();
      resolve();
    };
    const late = setTimeout(done, GIVE_UP_AFTER_MS);
    const stop = controller.subscribe(() => {
      if (!controller.getSnapshot().syncing) done();
    });
  });
}

/** Ask for these once more, as Meetings' own Try again does. Answers whether they all went. */
export async function sendWaiting(controller: MeetingsController, app: MeetingsApp, ids: readonly string[]): Promise<boolean> {
  const all: Here = () => true;
  const left = () => {
    const still = new Set(leftWaiting(controller.getSnapshot(), all).unsaved);
    return ids.filter((id) => still.has(id));
  };
  // Sound first: a note is not written while its own sound is still to become words.
  await controller.drainAudio();
  await idle(controller);
  for (const id of left()) await app.actions.retry(id);
  await idle(controller);
  if (left().length > 0) await controller.sync();
  await idle(controller);
  return left().length === 0;
}

/** Take these meetings off this device. Notes already saved are not touched. */
export async function deleteWaiting(app: MeetingsApp, ids: readonly string[]): Promise<boolean> {
  let all = true;
  for (const id of ids) {
    const done = await app.actions.discard(id);
    // One that finished and went while the question was open is no failure.
    if (!done.ok && done.why !== "no-meeting") all = false;
  }
  return all;
}

/** What is in no saved note, as text somebody can paste into one. Empty when it is only sound. */
export function wordsOnlyHere(records: readonly MeetingRecord[], ids: readonly string[]): string {
  return records.filter(({ session }) => ids.includes(session.id)).flatMap(({ session, acked, leftOver }) => {
    const held = new Set(acked.segmentIds);
    const missing = new Set(leftOver);
    // All of it, for one whose note isn't finished, where taken is not yet written, and for a copy that differs unnamed.
    const all = session.state !== "complete" || leftOver?.length === 0;
    const said = session.transcript.filter(({ id }) => all || !held.has(id) || missing.has(id)).map(({ text }) => text.trim());
    const typed = session.state === "complete" && session.notes === (acked.notes ?? "") ? "" : session.notes.trim();
    const words = [typed, ...said].filter((each) => each !== "").join("\n\n");
    return words === "" ? [] : [`${session.title}\n\n${words}`];
  }).join("\n\n\n");
}
