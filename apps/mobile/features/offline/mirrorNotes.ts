import type { NotesAsk } from "@context/offline-store";
import { inlineTags, noteHeading, noteProperties } from "../../../mcp/src/lists.js";
import { noteLede } from "../console/files/folderPage/lede";
import type { ListNote, PropertyValue } from "../console/files/listBlock/model";
import { during } from "../observability/timing/stalls";
import { currentEpoch } from "./epoch";
import type { CacheScope } from "./keys";
import { mirroredBodyAt, readIndex } from "./mirror";
import { parseEntry, type MirrorEntry } from "./mirrorIndex";
import type { MirrorStore, NoteFact } from "./mirrorStoreCore";

/**
 * Notes, and what each says of itself (its properties, heading and first
 * paragraph), asked of the phone's database as a question about some of them.
 *
 * What is read out of a note is kept beside its row, at the version it was read
 * from, and the database takes it away with the words (`offline-store/src/facts.js`).
 * So a screen reads the notes it shows and no others.
 */

/** A note in the copy, and what it says where that has been read. */
export interface KeptNote {
  entry: MirrorEntry;
  note: ListNote | null;
}

export interface NotesFound {
  rows: KeptNote[];
  /** Whether the list they come from is whole; `undefined` where it does not say. */
  listed: boolean | undefined;
}

/** `undefined` is a copy that cannot be asked this way: the caller reads the list. */
export async function notesAsked(store: MirrorStore, scope: CacheScope, workspaceId: string, ask: NotesAsk): Promise<NotesFound | undefined> {
  if (store.readNotes === undefined) return undefined;
  const read = () => store.readNotes!(scope, workspaceId, ask).catch(() => undefined);
  let raw = await read();
  // A list still in an older app's files: reading it whole moves it, once, and then it can be asked.
  if (raw === null && (await store.readIndex(scope, workspaceId).catch(() => null)) !== null) raw = await read();
  if (raw == null) return undefined;
  return during("titles-read", () => {
    const found = JSON.parse(raw) as { listedComplete: 0 | 1 | null; notes: [unknown, ListNote | null][] };
    const rows = new Map<string, KeptNote>();
    for (const [row, note] of found.notes) {
      const entry = parseEntry(row);
      if (entry !== null) rows.set(entry.path, { entry, note: entry.encrypted === true ? null : note });
    }
    return { rows: [...rows.values()], listed: found.listedComplete === null ? undefined : found.listedComplete === 1 };
  });
}

/** Whether the copy's list is known to be whole. */
export async function listedWhole(store: MirrorStore, scope: CacheScope, workspaceId: string): Promise<boolean> {
  const found = await notesAsked(store, scope, workspaceId, { at: [] });
  return (found === undefined ? (await readIndex(store, scope, workspaceId))?.listedComplete : found.listed) === true;
}

/** One note's row in the copy. */
export async function entryAt(store: MirrorStore, scope: CacheScope, workspaceId: string, path: string): Promise<MirrorEntry | undefined> {
  const found = await notesAsked(store, scope, workspaceId, { at: [path] });
  return found === undefined ? (await readIndex(store, scope, workspaceId))?.entries.get(path) : found.rows[0]?.entry;
}

export function listNoteOf(entry: MirrorEntry, body: string): ListNote {
  return {
    path: entry.path,
    ...(entry.updatedAt === undefined ? {} : { updatedAt: entry.updatedAt }),
    properties: noteProperties(body) as Record<string, PropertyValue>,
    inlineTags: inlineTags(body),
    heading: noteHeading(body) as string | null,
    // What a folder page draws under a project's title; see `folderPage/lede.ts`.
    lede: noteLede(body),
  };
}

/** What a note said, with what its row says now. */
export function listedNote(entry: MirrorEntry, note: ListNote): ListNote {
  return {
    ...note,
    ...(entry.updatedAt === undefined ? {} : { updatedAt: entry.updatedAt }),
    rawEtag: entry.rawEtag ?? entry.etag,
    ...(entry.noteId ? { noteId: entry.noteId } : {}),
  };
}

const READ_BATCH = 32;

/** The same rows, with the ones nothing has been read out of yet read now, and whether they could be kept. `null` stays where there are no words here. */
export async function readFacts(store: MirrorStore, scope: CacheScope, workspaceId: string, rows: readonly KeptNote[]): Promise<{ rows: KeptNote[]; kept: boolean }> {
  const epoch = currentEpoch();
  const out = [...rows];
  let kept = true;
  const wanted = out.flatMap((row, at) => (row.note === null && row.entry.body && row.entry.encrypted !== true ? [at] : []));
  for (let from = 0; from < wanted.length; from += READ_BATCH) {
    const facts: NoteFact[] = [];
    await Promise.all(
      wanted.slice(from, from + READ_BATCH).map(async (at) => {
        const { entry } = out[at]!;
        const body = await mirroredBodyAt(store, scope, workspaceId, entry);
        if (body === null) return;
        const note = listNoteOf(entry, body);
        out[at] = { entry, note };
        facts.push({ path: entry.path, etag: entry.etag, note });
      }),
    );
    if (epoch !== currentEpoch()) return { rows: [], kept: false };
    // Not kept is the next reader reading the notes again.
    if (facts.length > 0 && (await store.writeFacts?.(epoch, scope, workspaceId, facts).catch(() => false)) !== true) kept = false;
  }
  return { rows: out, kept };
}
