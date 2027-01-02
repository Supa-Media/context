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
  /** A refusal stays for another mount or reconnection, hidden from lists. */
  readonly refused?: string;
  /** A list cell uses the stricter SDK patch, as it does online. */
  readonly cell?: boolean;
}

export function sameValue(a: FieldValue, b: FieldValue): boolean {
  return a === b || (Array.isArray(a) && Array.isArray(b) &&
    a.length === b.length && a.every((item, index) => item === b[index]));
}

export function withChange(queue: readonly PropertyChange[], change: PropertyChange): PropertyChange[] {
  const prior = queue.find((entry) => entry.noteId === change.noteId && entry.key === change.key);
  if (prior && prior.at > change.at) {
    // The older direct write may have landed even though its reply came last.
    return queue.map((entry) => entry === prior && change.tried !== undefined
      ? { ...entry, tried: change.tried } : entry);
  }
  const others = queue.filter((entry) => entry !== prior);
  if (!prior) {
    if (change.tried !== undefined || change.theirs !== undefined || change.refused !== undefined ||
      !sameValue(change.was, change.value)) others.push(change);
  } else {
    const { theirs: _answered, tried, refused: _refused, ...edit } = change;
    // An asked or refused value wasn't drawn. Only the value actually seen can be the new base.
    const waiting = prior.theirs === undefined && prior.refused === undefined;
    const was = waiting ? prior.was : edit.was;
    const attempted = tried === undefined && waiting ? prior.tried : tried;
    if (attempted !== undefined) others.push({ ...edit, was, tried: attempted });
    else if (!sameValue(was, edit.value) || (prior.theirs !== undefined && !sameValue(prior.theirs, edit.value))) {
      others.push({ ...edit, was });
    }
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
    if (change.theirs !== undefined || change.refused !== undefined) continue;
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
