import { during } from "../observability/timing/stalls";
import { currentEpoch } from "./epoch";
import type { CacheScope } from "./keys";
import { isNotePath, mirroredBodyAt, readIndex } from "./mirror";
import { KEPT_LISTS_PATH, takeKeptListsDropped, type MirrorStore } from "./mirrorStoreCore";
import { FRONT_NOTES } from "../../../mcp/src/lists/grammar.js";
import type { ListNote, ListSource } from "../console/files/listBlock/model";
import { listNoteOf, listedNote, notesAsked, readFacts } from "./mirrorNotes";
import { withinDepth } from "./serverLists";

/**
 * The notes a folder list chooses from, read off this device's copy.
 *
 * A folder list (`docs/decisions/folder-lists.md`) filters notes by their
 * frontmatter, and the console has no server-side table of frontmatter: the
 * mirror is the one place every note the person can see is already held. So
 * this reads the mirror's index at exactly one clearance — the rule
 * `mirrorSearch.ts` states, so a `team` session never reads a body filed at
 * `private` — and parses the frontmatter of the notes under one folder.
 *
 * Only properties, the first heading and the first paragraph are kept, in
 * memory, keyed by etag so a note is re-read only when it changes. Encrypted notes are left out: their frontmatter is inside
 * the envelope. `forgetMirrorLists` drops it all beside every mirror clear.
 *
 * What is kept is also saved, in the mirror's own store, in a `lists` slot
 * beside the clearance's bodies (`docs/decisions/app-and-console/kept-list-notes.md`).
 * A launch otherwise read and parsed every note on the device before Home
 * could say one title. It is filed at the same clearance as the bodies it was
 * read from, the mirror's clears remove it with them, and a saved line is
 * used only while the index still names that note at that etag.
 */

interface Held {
  store: MirrorStore;
  epoch: number;
  notes: Map<string, { etag: string; note: ListNote }>;
  /** Something in it is not in the saved copy yet. */
  unsaved?: boolean;
  savedAt?: number;
}

/**
 * The least between two saves of what is kept. Each writes every note's title, megabytes in a large workspace, so a
 * save for every note somebody else changes held the phone up. One not saved yet costs the next launch reading the
 * few notes changed since. What a note taken away or sealed had said is never kept waiting.
 */
export const SAVE_EVERY_MS = 30_000;

const held = new Map<string, Held>();

const KEPT_PATH = KEPT_LISTS_PATH;
const KEPT_VERSION = 1;

/** What a launch before this one read out of the notes. Anything unreadable is nothing kept. */
async function kept(store: MirrorStore, scope: CacheScope, workspaceId: string): Promise<Held["notes"]> {
  const notes: Held["notes"] = new Map();
  try {
    const text = await store.readBody(scope, workspaceId, "lists", KEPT_PATH);
    if (text === null) return notes;
    const saved = during("titles-read", () => JSON.parse(text)) as { v?: unknown; notes?: unknown };
    if (saved.v !== KEPT_VERSION || !Array.isArray(saved.notes)) return notes;
    for (const line of saved.notes as Array<{ etag?: unknown; note?: { path?: unknown } }>) {
      if (typeof line?.etag !== "string" || typeof line.note?.path !== "string") continue;
      notes.set(line.note.path, { etag: line.etag, note: line.note as ListNote });
    }
  } catch {
    notes.clear();
  }
  return notes;
}
let generation = 0;

function keyOf(scope: CacheScope, workspaceId: string): string {
  return `${scope}\u001f${workspaceId}`;
}

export function forgetMirrorLists(workspaceId?: string): void {
  generation += 1;
  for (const key of [...held.keys()]) {
    if (workspaceId === undefined || key.endsWith(`\u001f${workspaceId}`)) held.delete(key);
  }
}

function inFolder(path: string, folder: string, subfolders: boolean): boolean {
  const prefix = folder === "" ? "" : `${folder}/`;
  if (!path.startsWith(prefix)) return false;
  const rest = path.slice(prefix.length);
  if (rest.split("/").some((segment) => segment.startsWith("."))) return false;
  return subfolders || !rest.includes("/");
}

const READ_BATCH = 32;

/**
 * The same from a copy that can be asked about one folder (`mirrorNotes.ts`):
 * its notes are read, and nothing of any other. `undefined` from one that cannot.
 */
async function folderNotes(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
  folder: string,
  subfolders: boolean,
  depth: number | undefined,
): Promise<ListSource | null | undefined> {
  const epoch = currentEpoch();
  const startedAt = generation;
  // A level's front notes are one further down (`withinDepth`).
  const level = subfolders ? (depth === undefined ? {} : { deep: depth - 1, fronts: FRONT_NOTES }) : { deep: 0 };
  const found = await notesAsked(store, scope, workspaceId, { within: [{ folder, ...level }] });
  if (found === undefined) return undefined;
  const here = found.rows.filter(
    ({ entry }) =>
      isNotePath(entry.path) && inFolder(entry.path, folder, subfolders) &&
      (depth === undefined || withinDepth(folder, entry.path, depth)) && entry.encrypted !== true,
  );
  const { rows: read } = await readFacts(store, scope, workspaceId, here);
  if (currentEpoch() !== epoch || generation !== startedAt) return null;
  const notes: ListNote[] = [];
  const missing: string[] = [];
  for (const { entry, note } of read) {
    if (note === null) missing.push(entry.path);
    else notes.push(listedNote(entry, note));
  }
  return { notes, complete: missing.length === 0 && found.listed !== false, ...(found.listed !== false ? { missing } : {}) };
}

export async function mirroredListNotes(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
  folder: string,
  subfolders: boolean,
  depth?: number,
): Promise<ListSource | null> {
  const some = await folderNotes(store, scope, workspaceId, folder, subfolders, depth);
  if (some !== undefined) return some;
  const epoch = currentEpoch();
  const startedAt = generation;
  const ended = (): boolean => currentEpoch() !== epoch || generation !== startedAt;
  const key = keyOf(scope, workspaceId);
  let memo = held.get(key);
  if (memo === undefined || memo.epoch !== epoch || memo.store !== store) {
    const notes = await kept(store, scope, workspaceId);
    if (ended()) return null;
    // Another read may have started the memo while this one was reading what was kept.
    const raced = held.get(key);
    if (raced !== undefined && raced.epoch === epoch && raced.store === store) memo = raced;
    else {
      memo = { store, epoch, notes };
      held.set(key, memo);
    }
  }

  const index = await readIndex(store, scope, workspaceId);
  if (ended() || index === null) return null;
  // A body removed since the last pass removed the record with it; what is still held is written again.
  let gone = takeKeptListsDropped(scope, workspaceId);
  let changed = gone;

  const notes: ListNote[] = [];
  const wanted = [];
  const missing: string[] = [];
  for (const entry of index.entries.values()) {
    if (!isNotePath(entry.path) || !inFolder(entry.path, folder, subfolders)) continue;
    if (depth !== undefined && !withinDepth(folder, entry.path, depth)) continue;
    if (entry.encrypted === true) continue;
    if (!entry.body) {
      missing.push(entry.path);
      continue;
    }
    const known = memo.notes.get(entry.path);
    if (known !== undefined && known.etag === entry.etag) notes.push(listedNote(entry, known.note));
    else wanted.push(entry);
  }
  for (let at = 0; at < wanted.length; at += READ_BATCH) {
    const batch = wanted.slice(at, at + READ_BATCH);
    const bodies = await Promise.all(batch.map((entry) => mirroredBodyAt(store, scope, workspaceId, entry)));
    if (ended()) return null;
    batch.forEach((entry, n) => {
      const body = bodies[n];
      if (body === null || body === undefined) {
        missing.push(entry.path);
        return;
      }
      const note = listNoteOf(entry, body);
      memo.notes.set(entry.path, { etag: entry.etag, note });
      changed = true;
      notes.push(listedNote(entry, note));
    });
  }
  // A note gone from the index is gone from memory too, not kept until a forget.
  // So is one the index now holds sealed or without its words: nothing read from it may outlive that.
  for (const path of [...memo.notes.keys()]) {
    const entry = index.entries.get(path);
    if (entry !== undefined && entry.encrypted !== true && entry.body) continue;
    memo.notes.delete(path);
    changed = gone = true;
  }
  if (changed) memo.unsaved = true;
  if (memo.unsaved === true && (gone || Date.now() - (memo.savedAt ?? -Infinity) >= SAVE_EVERY_MS)) {
    memo.unsaved = false;
    memo.savedAt = Date.now();
    const json = during("titles-write", () => JSON.stringify({ v: KEPT_VERSION, notes: [...memo.notes.values()] }));
    try {
      await store.writeBody(epoch, scope, workspaceId, "lists", KEPT_PATH, json);
      // A clear, or a note removed, while this was writing must not leave titles behind it.
      // Removing it here marks it dropped again, so the next pass writes what is true by then.
      if (ended() || takeKeptListsDropped(scope, workspaceId)) {
        await store.removeBody(scope, workspaceId, "lists", KEPT_PATH);
      }
    } catch {
      // Nothing saved is the next launch reading the notes again, as before.
    }
    if (ended()) return null;
  }
  const listed = index.listedComplete !== false;
  return { notes, complete: missing.length === 0 && listed, ...(listed ? { missing } : {}) };
}
