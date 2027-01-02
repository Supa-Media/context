import type { ChangeStore } from "./changeStore";
import type { FieldValue, PropertyChange } from "./propertyChanges";

export type Answer = "mine" | "theirs";
export type Say = (key: string, value: FieldValue) => string;
export type ChangeMark = { kind: "waiting" | "choose" | "refused"; change: PropertyChange };

export function markOf(queue: readonly PropertyChange[], noteId: string, key: string): ChangeMark | null {
  const change = queue.find(entry => entry.noteId === noteId && entry.key === key);
  if (!change) return null;
  if (change.refused !== undefined) return { kind: "refused", change };
  return { kind: change.theirs === undefined ? "waiting" : "choose", change };
}

export function needYou(queue: readonly PropertyChange[]): string | null {
  const notes = new Set(queue.filter(entry => entry.theirs !== undefined || entry.refused !== undefined)
    .map(entry => entry.noteId));
  if (!notes.size) return null;
  return notes.size === 1 ? "1 note needs you" : `${notes.size} notes need you`;
}

export function questionOf(change: PropertyChange, title: string, say: Say) {
  const { key, value } = change;
  const yours = value === null ? "Not set" : say(key, value);
  const theirs = change.theirs == null ? "Not set" : say(key, change.theirs);
  return {
    title: `Which ${key.replace(/[-_]+/g, " ")}?`,
    text: `“${title}” was also changed while you were offline.`,
    yours,
    theirs,
    keep: change.theirs == null ? "Leave it empty" : `Keep ${theirs}`,
    use: value === null ? "Clear it" : `Use ${yours}`,
    row: value === null ? "You cleared it" : `You picked ${yours}`,
  };
}

/** Settle compares the complete question and changes it within one serialized update. */
export async function answerConflict(
  store: ChangeStore,
  change: PropertyChange,
  which: Answer,
  clock: { newId(): string; now(): number },
  active: () => boolean = store.maySend,
): Promise<boolean> {
  if (!store.maySend()) return false;
  if (change.refused !== undefined) return which === "theirs" && store.settle(change, null, active);
  if (change.theirs === undefined) return false;
  const { theirs, tried: _oldAttempt, ...edit } = change;
  const next = which === "theirs" ? null : { ...edit, was: theirs, id: clock.newId(), at: clock.now() };
  return store.settle(change, next, active);
}

function priority(change: PropertyChange) {
  return change.refused !== undefined ? 1 : change.theirs !== undefined ? 2 : 0;
}

export function firstChanges(queue: readonly PropertyChange[]): PropertyChange[] {
  const notes = new Map<string, PropertyChange>();
  for (const change of queue) {
    const previous = notes.get(change.noteId);
    if (!previous || priority(change) > priority(previous)) notes.set(change.noteId, change);
  }
  return [...notes.values()];
}
