/** File waiting edits by account. */
import { maySend } from "../../../offline/filed";
import type { KeyValueStore } from "../../../offline/memory";
import {
  listOlderEdits,
  removeOlderEdit,
  stillWaits,
  waitsBehind,
  type OlderChange,
  type OlderEdit,
  type OlderText,
} from "../../../offline/olderEdits";
import type { PendingOp, PendingWrite } from "../../../offline/outbox";
import { classifyWriteFailure, type OpOutcome, type WriteOutcome } from "../../../offline/sync";
import { refusesOpen, toFileError } from "../browser/errors";
import { parentPath } from "../paths";
import type { FolderListing, OpenNote } from "../types";

export interface CheckedEdit {
  edit: OlderEdit;
  now: { path: string; text: string; etag: string } | null;
  changed: boolean;
}

export type OlderNoteRead =
  | { path: string; outcome: "read"; note: Pick<OpenNote, "path" | "text" | "etag" | "readOnly" | "encrypted"> }
  | { path: string; outcome: "error"; code: string; message: string }
  | { path: string; outcome: "deferred" };

export interface OlderEditsIO {
  store: KeyValueStore;
  workspaceId: string;
  canEdit: () => boolean;
  readNote: (path: string) => Promise<Pick<OpenNote, "path" | "text" | "etag" | "readOnly" | "encrypted">>;
  /** The batch read, where the host has one. Without it, notes are read one at a time. */
  readNotes?: (paths: readonly string[]) => Promise<readonly OlderNoteRead[]>;
  listFolder: (path: string) => Promise<Pick<FolderListing, "entries">>;
  sendWrite: (write: PendingWrite) => Promise<WriteOutcome>;
  sendOp: (op: PendingOp) => Promise<OpOutcome>;
}

export interface OlderEditsCheck {
  rows: CheckedEdit[];
  /** At least one edit could not be checked (a failed read, not a refusal); the list is not known to be complete. */
  incomplete: boolean;
}

type Look = CheckedEdit | "gone" | "unknown";
type NoteState = CheckedEdit["now"] | "missing" | "gone" | "unknown";
type NoteCache = Map<string, NoteState>;
type FolderCache = Map<string, boolean | "unknown">;

const looked = (look: Look): look is CheckedEdit => typeof look === "object";

const refused = (error: unknown) => refusesOpen(error) && classifyWriteFailure(toFileError(error)).kind !== "failed";

/** `files.readNotes` takes at most this many paths; ask in batches it accepts. */
const READ_BATCH = 50;
/** A backstop for a server that keeps deferring the same large notes; each round must make progress. */
const MAX_READ_ROUNDS = 100;

async function readFromServer(io: OlderEditsIO, path: string): Promise<NoteState> {
  try {
    const note = await io.readNote(path);
    if (note.readOnly || note.encrypted === true) return "gone";
    return { path: note.path, text: note.text, etag: note.etag };
  } catch (error) {
    if (!refused(error)) return "unknown";
    return toFileError(error).code === "FILE_NOT_FOUND" ? "missing" : "gone";
  }
}

async function readNow(io: OlderEditsIO, path: string, notes?: NoteCache): Promise<NoteState> {
  const known = notes?.get(path);
  if (known !== undefined) return known;
  const state = await readFromServer(io, path);
  notes?.set(path, state);
  return state;
}

async function folderThere(io: OlderEditsIO, path: string, folders?: FolderCache): Promise<boolean | "unknown"> {
  if (path === "") return true;
  const known = folders?.get(path);
  if (known !== undefined) return known;
  let answer: boolean | "unknown";
  try {
    const { entries } = await io.listFolder(parentPath(path));
    answer = entries.some((entry) => entry.kind === "folder" && entry.path === path && !entry.readOnly);
  } catch (error) {
    answer = refused(error) ? false : "unknown";
  }
  folders?.set(path, answer);
  return answer;
}

async function lookAtText(io: OlderEditsIO, edit: OlderText, notes?: NoteCache, folders?: FolderCache): Promise<Look> {
  const now = await readNow(io, edit.path, notes);
  if (now === "gone" || now === "unknown") return now;
  if (now !== "missing" && now !== null) return { edit, now, changed: now.etag !== edit.baseEtag };
  if (edit.baseEtag !== null) return "gone";
  const folder = await folderThere(io, parentPath(edit.path), folders);
  if (folder === "unknown") return "unknown";
  return folder ? { edit, now: null, changed: false } : "gone";
}

async function lookAtChange(io: OlderEditsIO, edit: OlderChange, notes?: NoteCache, folders?: FolderCache): Promise<Look> {
  const { kind, path, to, baseEtag } = edit.op;
  const foldersAsked: string[] = [];
  let now: CheckedEdit["now"] = null;
  if (kind === "folder") foldersAsked.push(parentPath(path));
  else if (kind === "folderMove" || kind === "folderTrash" || kind === "folderArchive") foldersAsked.push(path);
  else {
    const read = await readNow(io, path, notes);
    if (read === "unknown") return "unknown";
    if (read === "gone" || read === "missing" || read === null || read.path !== path) return "gone";
    now = read;
  }
  if (to !== undefined) foldersAsked.push(parentPath(to));
  for (const folder of foldersAsked) {
    const there = await folderThere(io, folder, folders);
    if (there !== true) return there === "unknown" ? "unknown" : "gone";
  }
  if (kind === "folder") {
    const already = await folderThere(io, path, folders);
    if (already !== false) return already === "unknown" ? "unknown" : "gone";
  }
  return { edit, now, changed: now !== null && now.etag !== baseEtag };
}

async function lookAtWith(io: OlderEditsIO, edit: OlderEdit, notes?: NoteCache, folders?: FolderCache): Promise<Look> {
  if (!io.canEdit() || !maySend(io.store)) return "gone";
  const look = await (edit.kind === "text" ? lookAtText(io, edit, notes, folders) : lookAtChange(io, edit, notes, folders));
  return io.canEdit() && maySend(io.store) ? look : "gone";
}

export async function lookAt(io: OlderEditsIO, edit: OlderEdit): Promise<Look> {
  return lookAtWith(io, edit);
}

/**
 * Read every note a batch of older edits needs before checking them, so a device with many waiting edits asks in a
 * few batched reads rather than one round trip per edit. A path the batch cannot answer is `unknown` (not empty).
 */
async function prefetchNotes(io: OlderEditsIO, paths: readonly string[]): Promise<NoteCache | undefined> {
  if (io.readNotes === undefined || paths.length === 0) return undefined;
  const notes: NoteCache = new Map();
  let asked = [...new Set(paths)];
  for (let round = 0; asked.length > 0 && round < MAX_READ_ROUNDS; round += 1) {
    const deferred: string[] = [];
    let progress = false;
    for (let at = 0; at < asked.length; at += READ_BATCH) {
      const batch = asked.slice(at, at + READ_BATCH);
      let results: readonly OlderNoteRead[];
      try {
        results = await io.readNotes(batch);
      } catch {
        for (const path of batch) notes.set(path, "unknown");
        continue;
      }
      const byPath = new Map(results.map((one) => [one.path, one] as const));
      for (const path of batch) {
        const result = byPath.get(path);
        if (result === undefined) {
          notes.set(path, "unknown");
          continue;
        }
        if (result.outcome === "deferred") {
          deferred.push(path);
          continue;
        }
        progress = true;
        if (result.outcome === "error") {
          notes.set(path, result.code === "FILE_NOT_FOUND" ? "missing" : result.code === "STORAGE_UNSAFE" ? "unknown" : "gone");
        } else {
          const note = result.note;
          notes.set(path, note.readOnly || note.encrypted === true ? "gone" : { path: note.path, text: note.text, etag: note.etag });
        }
      }
    }
    if (!progress) {
      for (const path of deferred) notes.set(path, "unknown");
      asked = [];
      break;
    }
    asked = deferred;
  }
  for (const path of asked) notes.set(path, "unknown");
  return notes;
}

/** The note paths a full check reads with the per-note read, for the batch prefetch. */
function notePathsOf(all: readonly OlderEdit[]): string[] {
  const paths: string[] = [];
  for (const edit of all) {
    if (edit.kind === "text") paths.push(edit.path);
    else if (edit.op.kind === "trash" || edit.op.kind === "archive" || edit.op.kind === "move") paths.push(edit.op.path);
  }
  return paths;
}

const alreadyThere = (look: CheckedEdit) => look.edit.kind === "text" && look.now !== null && look.now.text === look.edit.text;

export async function checkOlderEditsWithStatus(io: OlderEditsIO): Promise<OlderEditsCheck> {
  if (!io.canEdit() || !maySend(io.store)) return { rows: [], incomplete: false };
  let all: OlderEdit[];
  try {
    all = await listOlderEdits(io.store, io.workspaceId);
  } catch {
    return { rows: [], incomplete: true };
  }
  const notes = await prefetchNotes(io, notePathsOf(all));
  const folders: FolderCache = new Map();
  const texts = all.filter((edit): edit is OlderText => edit.kind === "text");
  const shown: CheckedEdit[] = [];
  const settled = new Set<OlderText>();
  let incomplete = false;
  for (const edit of all) {
    if (edit.kind === "change" && waitsBehind(edit, texts.filter((text) => !settled.has(text)))) continue;
    let look: Look;
    try {
      look = await lookAtWith(io, edit, notes, folders);
    } catch {
      look = "unknown";
    }
    if (look === "unknown") {
      incomplete = true;
      continue;
    }
    if (!looked(look)) continue;
    if (alreadyThere(look)) settled.add(edit as OlderText);
    else shown.push(look);
  }
  return { rows: shown, incomplete };
}

export async function checkOlderEdits(io: OlderEditsIO): Promise<CheckedEdit[]> {
  return (await checkOlderEditsWithStatus(io)).rows;
}

export type SendResult =
  | { kind: "sent"; path: string | null }
  | { kind: "changed"; look: CheckedEdit }
  | { kind: "gone" }
  | { kind: "failed" };

export async function sendOlderEdit(io: OlderEditsIO, seen: CheckedEdit): Promise<SendResult> {
  try {
    const { edit } = seen;
    if (!(await stillWaits(io.store, io.workspaceId, edit))) return { kind: "gone" };
    const look = await lookAt(io, edit);
    if (look === "gone") return { kind: "gone" };
    if (look === "unknown") return { kind: "failed" };
    if (look.now?.etag !== seen.now?.etag || look.now?.path !== seen.now?.path) return { kind: "changed", look };
    const path = look.now?.path ?? edit.path;
    const etag = look.now?.etag ?? null;
    const sent = edit.kind === "text"
      ? await io.sendWrite({ path, text: edit.text, baseEtag: etag, queuedAt: 0, updatedAt: 0, state: "pending", attempts: 0 })
      : await io.sendOp({ ...edit.op, baseEtag: etag });
    if (sent.kind === "conflict") {
      const again = await lookAt(io, edit);
      if (again === "gone") return { kind: "gone" };
      if (again === "unknown" || (again.now?.etag ?? null) === etag) return { kind: "failed" };
      return { kind: "changed", look: again };
    }
    if (sent.kind !== "written" && sent.kind !== "done") return { kind: "failed" };
    // A sent edit is not done until the waiting record is actually gone from this device; otherwise it can reappear
    // later and be sent again over newer words.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await removeOlderEdit(io.store, edit);
      } catch {
        continue;
      }
      if (!(await stillWaits(io.store, io.workspaceId, edit))) {
        return { kind: "sent", path: edit.kind === "text" ? path : opensAfter(edit.op, sent.kind === "done" ? sent.to : undefined) };
      }
    }
    return { kind: "failed" };
  } catch {
    return { kind: "failed" };
  }
}

function opensAfter(op: PendingOp, landed: string | undefined): string | null {
  return op.kind === "move" ? (landed ?? op.to ?? null) : null;
}

export async function discardOlderEdit(io: OlderEditsIO, seen: CheckedEdit): Promise<"discarded" | "gone" | "failed"> {
  try {
    const look = await lookAt(io, seen.edit);
    if (!looked(look)) return look === "gone" ? "gone" : "failed";
    await removeOlderEdit(io.store, seen.edit);
    return (await stillWaits(io.store, io.workspaceId, seen.edit)) ? "failed" : "discarded";
  } catch {
    return "failed";
  }
}
