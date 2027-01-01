import { currentEpoch } from "../epoch";
import { isWritableProperty, noteProperties, propertyEdit } from "@context/sdk/operations";
import { unchanged, type ChangeStore } from "./changeStore";
import { settle, type PropertyChange } from "./propertyChanges";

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
  left: { change: PropertyChange; why: "asked" | "gone" | "refused" }[];
  stopped: boolean;
}

/** Each retry starts from the whole note again, including other people's edits. */
export async function sendChanges(store: ChangeStore, io: ChangeIO, onSaved?: (change: PropertyChange) => void): Promise<SendResult> {
  const epoch = currentEpoch();
  const result: SendResult = { saved: 0, left: [], stopped: false };
  const byNote = new Map<string, PropertyChange[]>();
  for (const change of await store.list()) {
    if (change.theirs !== undefined) {
      result.left.push({ change, why: "asked" });
    } else if (!isWritableProperty(change.key)) {
      result.left.push({ change, why: "refused" });
    } else {
      const fields = byNote.get(change.noteId);
      if (fields) fields.push(change);
      else byNote.set(change.noteId, [change]);
    }
  }

  for (const [noteId, fields] of byNote) {
    let waiting = fields;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (epoch !== currentEpoch()) return { ...result, stopped: true };
      let note: ReadNote | null;
      try {
        note = await io.read(noteId, waiting[0]!.path);
      } catch {
        return { ...result, stopped: true };
      }
      if (epoch !== currentEpoch()) return { ...result, stopped: true };
      const afterRead = await store.list();
      waiting = waiting.filter((change) => afterRead.some((entry) => unchanged(entry, change)));
      if (!note || note.noteId !== noteId || note.readOnly || note.encrypted || !note.etag) {
        const why = !note || note.noteId !== noteId ? "gone" : "refused";
        for (const change of waiting) result.left.push({ change, why });
        break;
      }

      const properties = noteProperties(note.text);
      const candidates: PropertyChange[] = [];
      for (const change of waiting) {
        const now = properties[change.key] ?? null;
        switch (settle(change, now)) {
          case "ask": {
            const asked = { ...change, theirs: now };
            await store.settle(change, asked);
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
        const edit = propertyEdit.apply(text, [[change.key, change.value]]);
        if ("error" in edit) result.left.push({ change, why: "refused" });
        else {
          text = edit.text;
          writes.push(change);
        }
      }
      if (!writes.length) break;
      // A previous attempt may have landed. Keep its confirmed value as the
      // base if a version conflict makes us read again after this attempt.
      const sending = writes.map((change) => ({
        ...change, was: properties[change.key] ?? null, tried: change.value,
      }));
      const marked = await store.markTried(writes, sending);
      if (!sending.every((field) => marked.some((entry) => unchanged(entry, field)))) continue;
      if (epoch !== currentEpoch()) return { ...result, stopped: true };
      let outcome;
      try {
        outcome = await io.write(note.path, text, note.etag, noteId);
      } catch {
        return { ...result, stopped: true };
      }
      if (epoch !== currentEpoch()) return { ...result, stopped: true };
      if (outcome !== "saved") {
        // A definite refusal or conflict rules out a lost success. A newer
        // edit made during the request belongs to the next pass.
        const remaining = await store.notWritten(sending);
        waiting = sending
          .map(({ tried: _attempt, ...change }) => change)
          .filter((change) => remaining.some((entry) => unchanged(entry, change)));
        if (outcome === "refused") {
          for (const change of waiting) result.left.push({ change, why: "refused" });
          break;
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
