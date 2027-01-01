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
  write(path: string, text: string, etag: string, noteId: string): Promise<"saved" | "conflict">;
}

export interface SendResult {
  saved: number;
  left: { change: PropertyChange; why: "asked" | "gone" | "refused" }[];
  stopped: boolean;
}

/** Each retry starts from the whole note again, including other people's edits. */
export async function sendChanges(store: ChangeStore, io: ChangeIO): Promise<SendResult> {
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
      let note: ReadNote | null;
      try {
        note = await io.read(noteId, waiting[0]!.path);
      } catch {
        return { ...result, stopped: true };
      }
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
      try {
        if (await io.write(note.path, text, note.etag, noteId) === "conflict") {
          waiting = writes;
          continue;
        }
      } catch {
        return { ...result, stopped: true };
      }
      for (const change of writes) {
        await store.settle(change, null);
        result.saved++;
      }
      break;
    }
  }
  return result;
}
