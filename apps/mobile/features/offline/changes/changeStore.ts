import { maySend } from "../filed";
import { currentEpoch } from "../epoch";
import { keyFor, parseKey } from "../keys";
import type { KeyValueStore } from "../memory";
import { sameValue, withChange, type FieldValue, type PropertyChange } from "./propertyChanges";

export interface ChangeStore {
  account(): string | null;
  maySend(): boolean;
  defer(noteId: string): void;
  takeDeferred(): string | undefined;
  list(options?: { countLosses: true }): Promise<PropertyChange[]>;
  add(change: PropertyChange): Promise<PropertyChange[]>;
  addMany(changes: readonly PropertyChange[]): Promise<PropertyChange[]>;
  markTried(fields: readonly PropertyChange[], sending: readonly PropertyChange[]): Promise<PropertyChange[]>;
  notWritten(sending: readonly PropertyChange[]): Promise<PropertyChange[]>;
  settle(seen: PropertyChange, next: PropertyChange | null, active?: () => boolean): Promise<boolean>;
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
    (entry.refused === undefined || typeof entry.refused === "string") &&
    (entry.cell === undefined || typeof entry.cell === "boolean") &&
    isValue(entry.was) && isValue(entry.value) &&
    (entry.tried === undefined || isValue(entry.tried)) &&
    (entry.theirs === undefined || isValue(entry.theirs));
}

export function unchanged(a: PropertyChange, b: PropertyChange): boolean {
  return a.id === b.id && a.noteId === b.noteId && a.key === b.key &&
    a.refused === b.refused && a.cell === b.cell &&
    a.path === b.path && a.at === b.at && sameValue(a.was, b.was) && sameValue(a.value, b.value) &&
    (a.tried === undefined || b.tried === undefined ? a.tried === b.tried : sameValue(a.tried, b.tried)) &&
    (a.theirs === undefined || b.theirs === undefined
      ? a.theirs === b.theirs
      : sameValue(a.theirs, b.theirs));
}

// Handles opened separately on the same store share one read/modify/write sequence per key.
const pending = new WeakMap<KeyValueStore, Map<string, Promise<void>>>();

// A failed request goes last on the next pass without changing the persisted order.
const deferred = new WeakMap<KeyValueStore, Map<string, string>>();

export function changeStore(kv: KeyValueStore, workspaceId: string): ChangeStore {
  const key = keyFor("change", workspaceId);
  const epoch = currentEpoch();
  const account = kv.filed?.account() ?? null;
  const mine = () => epoch === currentEpoch() && maySend(kv) &&
    (kv.filed === undefined || kv.filed.account() === account);
  const last = deferred.get(kv) ?? new Map<string, string>();
  deferred.set(kv, last);
  const tails = pending.get(kv) ?? new Map<string, Promise<void>>();
  pending.set(kv, tails);

  async function read(countLosses = false): Promise<PropertyChange[]> {
    const raw = kv.getOrThrow ? await kv.getOrThrow(key) : await kv.get(key);
    if (raw === null && !countLosses) return [];
    const saved = raw === null ? null : JSON.parse(raw);
    if (saved?.version !== 1 || saved.workspaceId !== workspaceId || !Array.isArray(saved.changes)) {
      throw new Error("Cannot read the waiting changes.");
    }
    const valid = saved.changes.filter(isChange);
    if (countLosses && saved.changes.length && !valid.length) throw new Error("No readable changes.");
    return valid;
  }

  function update(edit: (queue: PropertyChange[]) => PropertyChange[]): Promise<PropertyChange[]> {
    const result = (tails.get(key) ?? Promise.resolve()).then(async () => {
      const queue = await read();
      const changes = edit(queue);
      if (changes === queue) return queue;
      if (!mine()) throw new Error("The session has ended.");
      // Native removal is best effort. Persist the undo before reclaiming its key.
      await kv.set(key, JSON.stringify({ version: 1, workspaceId, changes }));
      if (!changes.length && mine()) await kv.remove(key).catch(() => {});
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
    account: () => account,
    maySend: mine,
    defer(noteId) {
      last.set(key, noteId);
    },
    takeDeferred() {
      const id = last.get(key);
      last.delete(key);
      return id;
    },
    async list(options) {
      await tails.get(key);
      return read(options?.countLosses);
    },
    add(change) {
      return update((queue) => withChange(queue, change));
    },
    addMany(changes) {
      return update((queue) => changes.reduce(withChange, queue));
    },
    markTried(fields, sending) {
      // Mark the entire note together, so a concurrent undo cannot slip between fields.
      return update((queue) => {
        if (!fields.every((field) => queue.some((entry) => unchanged(entry, field)))) return queue;
        return queue.map((entry) => {
          const index = fields.findIndex((field) => unchanged(entry, field));
          return sending[index] ?? entry;
        });
      });
    },
    notWritten(sending) {
      return update((queue) => queue.flatMap((entry) => {
        // Edits made during the request inherit its marker, even an undo.
        const { tried, ...edit } = entry;
        if (tried === undefined || entry.theirs !== undefined || !sending.some((sent) =>
          sent.noteId === entry.noteId && sent.key === entry.key &&
          sameValue(sent.was, entry.was) && sameValue(sent.value, tried))) return [entry];
        return sameValue(edit.was, edit.value) ? [] : [edit];
      }));
    },
    async settle(seen, next, active) {
      let matched = false;
      await update((queue) => {
        if (active && !active()) return queue;
        const index = queue.findIndex((entry) => unchanged(entry, seen));
        if (index === -1) return queue;
        matched = true;
        const changes = queue.slice();
        if (next === null) changes.splice(index, 1);
        else changes[index] = next;
        return changes;
      });
      return matched;
    },
  };
}

export async function workspacesWaiting(kv: KeyValueStore): Promise<string[]> {
  const ids = new Set<string>();
  for (const key of await kv.keys()) {
    const parsed = parseKey(key);
    if (parsed?.kind === "change" && parsed.path === "") ids.add(parsed.workspaceId);
  }
  return [...ids];
}

export async function changesWaiting(kv: KeyValueStore, onListed?: (count: number) => void) {
  const ids = await workspacesWaiting(kv);
  onListed?.(ids.length);
  let pending = 0;
  let conflicted = 0;
  for (const id of ids) {
    // Count a known but unreadable queue once so sign-out still warns.
    const changes = await changeStore(kv, id).list({ countLosses: true }).catch(() => null);
    if (!changes) {
      pending++;
      continue;
    }
    for (const change of changes) {
      if (change.theirs === undefined && change.refused === undefined) pending++;
      else conflicted++;
    }
  }
  return { pending, conflicted };
}
