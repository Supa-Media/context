import { currentTypingEpoch } from "../epoch";
import { keyFor } from "../keys";
import type { KeyValueStore } from "../memory";
import { sameValue, withChange, type FieldValue, type PropertyChange } from "./propertyChanges";

export interface ChangeStore {
  list(): Promise<PropertyChange[]>;
  add(change: PropertyChange): Promise<PropertyChange[]>;
  settle(seen: PropertyChange, next: PropertyChange | null): Promise<PropertyChange[]>;
}

function isValue(value: unknown): value is FieldValue {
  return value === null || typeof value === "string" ||
    (Array.isArray(value) && value.every((item) => typeof item === "string"));
}

function isChange(value: unknown): value is PropertyChange {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Partial<PropertyChange>;
  return typeof entry.id === "string" && entry.id !== "" &&
    typeof entry.noteId === "string" && entry.noteId !== "" &&
    typeof entry.path === "string" && entry.path !== "" &&
    typeof entry.key === "string" && entry.key !== "" &&
    typeof entry.at === "number" && Number.isFinite(entry.at) &&
    isValue(entry.was) && isValue(entry.value) &&
    (entry.theirs === undefined || isValue(entry.theirs));
}

export function unchanged(a: PropertyChange, b: PropertyChange): boolean {
  return a.id === b.id && a.noteId === b.noteId && a.key === b.key &&
    a.path === b.path && a.at === b.at && sameValue(a.was, b.was) && sameValue(a.value, b.value) &&
    (a.theirs === undefined || b.theirs === undefined
      ? a.theirs === b.theirs
      : sameValue(a.theirs, b.theirs));
}

// Handles opened separately on the same store share one read/modify/write sequence per key.
const pending = new WeakMap<KeyValueStore, Map<string, Promise<void>>>();

export function changeStore(kv: KeyValueStore, workspaceId: string): ChangeStore {
  const key = keyFor("change", workspaceId);
  const epoch = currentTypingEpoch();
  const tails = pending.get(kv) ?? new Map<string, Promise<void>>();
  pending.set(kv, tails);

  async function read(): Promise<PropertyChange[]> {
    const raw = kv.getOrThrow ? await kv.getOrThrow(key) : await kv.get(key);
    if (raw === null) return [];
    const saved = JSON.parse(raw);
    if (saved?.version !== 1 || saved.workspaceId !== workspaceId || !Array.isArray(saved.changes)) {
      throw new Error("Cannot read the waiting changes.");
    }
    return saved.changes.filter(isChange);
  }

  function update(edit: (queue: PropertyChange[]) => PropertyChange[]): Promise<PropertyChange[]> {
    const result = (tails.get(key) ?? Promise.resolve()).then(async () => {
      const queue = await read();
      const changes = edit(queue);
      if (epoch !== currentTypingEpoch()) throw new Error("The session has ended.");
      if (changes !== queue) {
        if (changes.length === 0) await kv.remove(key);
        else await kv.set(key, JSON.stringify({ version: 1, workspaceId, changes }));
      }
      return changes;
    });
    // The caller sees a failure. The next edit can still try the store.
    const tail = result.then(() => {}, () => {});
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return result;
  }

  return {
    async list() {
      await tails.get(key);
      return read();
    },
    add(change) {
      return update((queue) => withChange(queue, change));
    },
    settle(seen, next) {
      return update((queue) => {
        const index = queue.findIndex((entry) => unchanged(entry, seen));
        if (index === -1) return queue;
        const changes = queue.slice();
        if (next === null) changes.splice(index, 1);
        else changes[index] = next;
        return changes;
      });
    },
  };
}
