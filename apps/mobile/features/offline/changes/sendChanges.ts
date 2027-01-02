import { setNoteProperty } from "../../../../mcp/src/lists.js";
import { isWritableProperty, noteProperties, propertyEdit } from "@context/sdk/operations";
import { unchanged, type ChangeStore } from "./changeStore";
import { settle, type FieldValue, type PropertyChange } from "./propertyChanges";

interface ReadNote {
  path: string;
  noteId: string;
  text: string;
  etag: string;
  readOnly?: boolean;
  encrypted?: boolean;
}

export interface ChangeIO {
  read(noteId: string, path: string): Promise<ReadNote | null>;
  write(path: string, text: string, etag: string, noteId: string): Promise<"saved" | "conflict" | "refused">;
}

export interface SendResult {
  saved: number;
  left: { change: PropertyChange; why: "asked" | "gone" | "busy" | "refused" }[];
  stopped: boolean;
}

/** Match the two online writers: a single displayed cell, or a whole property. */
export function applyChange(text: string, key: string, value: FieldValue, cell = false): { text: string } | { error: string } {
  if (cell) return propertyEdit.apply(text, [[key, value]]);
  const changed = setNoteProperty(text, key, value) as { text: string } | { error: string };
  if ("error" in changed || !text) return changed;
  // Let the SDK check the target and fences independently of the intended value.
  // A whole-property edit may trim words or clear a list, but must never eat a nested map or the body.
  const safe = propertyEdit.apply(text, [[key, []]]);
  return "error" in safe ? safe : changed;
}

/** Each retry starts from the whole note again, including other people's edits. */
export async function sendChanges(
  store: ChangeStore,
  io: ChangeIO,
  onSaved?: (change: PropertyChange) => void,
  retryRefused = true,
  onDecision?: () => void,
  inFlight?: (change: PropertyChange) => boolean,
): Promise<SendResult> {
  const result: SendResult = { saved: 0, left: [], stopped: false };
  if (!store.maySend()) return { ...result, stopped: true };
  async function refuse(change: PropertyChange, reason: string) {
    const refused = { ...change, refused: reason };
    if (change.refused !== reason && await store.settle(change, refused)) onDecision?.();
    result.left.push({ change: refused, why: "refused" });
  }
  const byNote = new Map<string, PropertyChange[]>();
  for (const change of await store.list()) {
    if (!store.maySend()) return { ...result, stopped: true };
    if (inFlight?.(change)) continue;
    if (change.theirs !== undefined) {
      result.left.push({ change, why: "asked" });
    } else if (change.refused !== undefined && !retryRefused) {
      continue;
    } else if (!isWritableProperty(change.key)) {
      await refuse(change, "not allowed");
    } else {
      const fields = byNote.get(change.noteId);
      if (fields) fields.push(change);
      else byNote.set(change.noteId, [change]);
    }
  }

  const notes = [...byNote];
  const deferred = store.takeDeferred();
  const last = notes.findIndex(([id]) => id === deferred);
  if (last !== -1) notes.push(...notes.splice(0, last + 1));
  for (const [noteId, fields] of notes) {
    let waiting = fields;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (!store.maySend()) return { ...result, stopped: true };
      let note: ReadNote | null;
      try {
        note = await io.read(noteId, waiting[0]!.path);
      } catch {
        if (store.maySend()) store.defer(noteId);
        return { ...result, stopped: true };
      }
      if (!store.maySend()) return { ...result, stopped: true };
      const afterRead = await store.list();
      if (!store.maySend()) return { ...result, stopped: true };
      waiting = waiting.filter((change) => afterRead.some((entry) => unchanged(entry, change)));
      if (!note || note.noteId !== noteId) {
        for (const change of waiting) result.left.push({ change, why: "gone" });
        break;
      }
      if (note.readOnly || note.encrypted || !note.etag) {
        const reason = note.encrypted ? "sealed" : note.readOnly ? "read only" : "not allowed";
        for (const change of waiting) await refuse(change, reason);
        break;
      }

      const properties = noteProperties(note.text);
      const candidates: PropertyChange[] = [];
      for (const change of waiting) {
        const now = properties[change.key] ?? null;
        switch (settle(change, now)) {
          case "ask": {
            const { refused: _refused, ...edit } = change;
            const asked = { ...edit, theirs: now };
            if (await store.settle(change, asked)) onDecision?.();
            result.left.push({ change: asked, why: "asked" });
            break;
          }
          case "done":
            await store.settle(change, null);
            onSaved?.(change);
            result.saved++;
            break;
          case "write":
            candidates.push(change);
            break;
        }
      }
      if (!candidates.length) break;
      const current = await store.list();
      const writes: PropertyChange[] = [];
      let text = note.text;
      for (const change of candidates) {
        // A person may have undone or replaced a change while the read was in flight.
        if (!current.some((entry) => unchanged(entry, change))) continue;
        const edit = applyChange(text, change.key, change.value, change.cell);
        if ("error" in edit) await refuse(change, "not allowed");
        else {
          text = edit.text;
          writes.push(change);
        }
      }
      if (!writes.length) break;
      // A previous attempt may have landed. Keep its confirmed value as the
      // base if a version conflict makes us read again after this attempt.
      const sending = writes.map(({ refused: _refused, ...change }) => ({
        ...change, was: properties[change.key] ?? null, tried: change.value,
      }));
      const marked = await store.markTried(writes, sending);
      if (!sending.every((field) => marked.some((entry) => unchanged(entry, field)))) continue;
      if (!store.maySend()) return { ...result, stopped: true };
      let outcome;
      try {
        outcome = await io.write(note.path, text, note.etag, noteId);
      } catch {
        if (store.maySend()) store.defer(noteId);
        return { ...result, stopped: true };
      }
      if (!store.maySend()) return { ...result, stopped: true };
      if (outcome !== "saved") {
        // A definite refusal or conflict rules out a lost success. A newer
        // edit made during the request belongs to the next pass.
        const remaining = await store.notWritten(sending);
        waiting = sending
          .map(({ tried: _attempt, ...change }) => change)
          .filter((change) => remaining.some((entry) => unchanged(entry, change)));
        if (outcome === "refused") {
          for (const change of waiting) await refuse(change, "not allowed");
          break;
        }
        if (attempt === 2) {
          for (const change of waiting) result.left.push({ change, why: "busy" });
        }
        if (!waiting.length) break;
        continue;
      }
      for (const change of sending) {
        await store.settle(change, null);
        onSaved?.(change);
        result.saved++;
      }
      break;
    }
  }
  return result;
}
