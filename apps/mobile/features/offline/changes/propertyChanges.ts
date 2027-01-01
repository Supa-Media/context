import type { ListNote, PropertyValue } from "../../console/files/listBlock/model";

export type FieldValue = PropertyValue | null;

export interface PropertyChange {
  readonly id: string;
  readonly noteId: string;
  readonly path: string;
  readonly key: string;
  readonly was: FieldValue;
  readonly value: FieldValue;
  readonly at: number;
  /** Value of the last write whose answer may have been lost. */
  readonly tried?: FieldValue;
  /** Present when somebody else changed this field, including clearing it. */
  readonly theirs?: FieldValue;
}

export function sameValue(a: FieldValue, b: FieldValue): boolean {
  return a === b || (Array.isArray(a) && Array.isArray(b) &&
    a.length === b.length && a.every((item, index) => item === b[index]));
}

export function withChange(queue: readonly PropertyChange[], change: PropertyChange): PropertyChange[] {
  const prior = queue.find((entry) => entry.noteId === change.noteId && entry.key === change.key);
  // Only a person's answer to a conflict moves the base. A cleared field is a real answer.
  const was = prior === undefined ? change.was : prior.theirs === undefined ? prior.was : prior.theirs;
  const others = queue.filter((entry) => entry !== prior);
  if (!prior) {
    if (change.tried !== undefined || change.theirs !== undefined || !sameValue(was, change.value)) others.push(change);
  } else {
    const { theirs: _answered, tried: _previous, ...edit } = change;
    // After a conflict the new base is known. Otherwise an undo must survive a lost reply.
    if (prior.theirs === undefined && prior.tried !== undefined) others.push({ ...edit, was, tried: prior.tried });
    else if (!sameValue(was, change.value)) others.push({ ...edit, was });
  }
  return others;
}

export function settle(change: PropertyChange, now: FieldValue): "done" | "write" | "ask" {
  if (sameValue(change.value, now)) return "done";
  if (change.tried !== undefined && sameValue(change.tried, now)) return "write";
  return sameValue(change.was, now) ? "write" : "ask";
}

/** A moved note keeps its changes. A replacement at the same path gets none of them. */
export function overlaid(notes: readonly ListNote[], queue: readonly PropertyChange[]): readonly ListNote[] {
  if (!queue.length) return notes;
  const byNote = new Map<string, PropertyChange[]>();
  for (const change of queue) {
    const fields = byNote.get(change.noteId);
    if (fields) fields.push(change);
    else byNote.set(change.noteId, [change]);
  }

  let result: ListNote[] | undefined;
  for (const [index, note] of notes.entries()) {
    if (!note.noteId) continue;
    const fields = byNote.get(note.noteId);
    if (!fields) continue;
    const properties = new Map(Object.entries(note.properties));
    for (const { key, value } of fields) {
      if (value === null) properties.delete(key);
      else properties.set(key, value);
    }
    result ??= notes.slice();
    result[index] = { ...note, properties: Object.fromEntries(properties) };
  }
  return result ?? notes;
}
