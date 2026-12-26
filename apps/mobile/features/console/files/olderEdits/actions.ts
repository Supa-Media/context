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

export interface OlderEditsIO {
  store: KeyValueStore;
  workspaceId: string;
  canEdit: () => boolean;
  readNote: (path: string) => Promise<Pick<OpenNote, "path" | "text" | "etag" | "readOnly" | "encrypted">>;
  listFolder: (path: string) => Promise<Pick<FolderListing, "entries">>;
  sendWrite: (write: PendingWrite) => Promise<WriteOutcome>;
  sendOp: (op: PendingOp) => Promise<OpOutcome>;
}

type Look = CheckedEdit | "gone" | "unknown";

const looked = (look: Look): look is CheckedEdit => typeof look === "object";

const refused = (error: unknown) => refusesOpen(error) && classifyWriteFailure(toFileError(error)).kind !== "failed";

async function readNow(io: OlderEditsIO, path: string): Promise<CheckedEdit["now"] | "missing" | "gone" | "unknown"> {
  try {
    const note = await io.readNote(path);
    if (note.readOnly || note.encrypted === true) return "gone";
    return { path: note.path, text: note.text, etag: note.etag };
  } catch (error) {
    if (!refused(error)) return "unknown";
    return toFileError(error).code === "FILE_NOT_FOUND" ? "missing" : "gone";
  }
}

async function folderThere(io: OlderEditsIO, path: string): Promise<boolean | "unknown"> {
  if (path === "") return true;
  try {
    const { entries } = await io.listFolder(parentPath(path));
    return entries.some((entry) => entry.kind === "folder" && entry.path === path && !entry.readOnly);
  } catch (error) {
    return refused(error) ? false : "unknown";
  }
}

async function lookAtText(io: OlderEditsIO, edit: OlderText): Promise<Look> {
  const now = await readNow(io, edit.path);
  if (now === "gone" || now === "unknown") return now;
  if (now !== "missing" && now !== null) return { edit, now, changed: now.etag !== edit.baseEtag };
  if (edit.baseEtag !== null) return "gone";
  const folder = await folderThere(io, parentPath(edit.path));
  if (folder === "unknown") return "unknown";
  return folder ? { edit, now: null, changed: false } : "gone";
}

async function lookAtChange(io: OlderEditsIO, edit: OlderChange): Promise<Look> {
  const { kind, path, to, baseEtag } = edit.op;
  const folders: string[] = [];
  let now: CheckedEdit["now"] = null;
  if (kind === "folder") folders.push(parentPath(path));
  else if (kind === "folderMove" || kind === "folderTrash" || kind === "folderArchive") folders.push(path);
  else {
    const read = await readNow(io, path);
    if (read === "unknown") return "unknown";
    if (read === "gone" || read === "missing" || read === null || read.path !== path) return "gone";
    now = read;
  }
  if (to !== undefined) folders.push(parentPath(to));
  for (const folder of folders) {
    const there = await folderThere(io, folder);
    if (there !== true) return there === "unknown" ? "unknown" : "gone";
  }
  if (kind === "folder") {
    const already = await folderThere(io, path);
    if (already !== false) return already === "unknown" ? "unknown" : "gone";
  }
  return { edit, now, changed: now !== null && now.etag !== baseEtag };
}

export async function lookAt(io: OlderEditsIO, edit: OlderEdit): Promise<Look> {
  if (!io.canEdit() || !maySend(io.store)) return "gone";
  const look = await (edit.kind === "text" ? lookAtText(io, edit) : lookAtChange(io, edit));
  return io.canEdit() && maySend(io.store) ? look : "gone";
}

const alreadyThere = (look: CheckedEdit) => look.edit.kind === "text" && look.now !== null && look.now.text === look.edit.text;

export async function checkOlderEdits(io: OlderEditsIO): Promise<CheckedEdit[]> {
  if (!io.canEdit() || !maySend(io.store)) return [];
  const all = await listOlderEdits(io.store, io.workspaceId);
  const texts = all.filter((edit): edit is OlderText => edit.kind === "text");
  const shown: CheckedEdit[] = [];
  const settled = new Set<OlderText>();
  for (const edit of all) {
    if (edit.kind === "change" && waitsBehind(edit, texts.filter((text) => !settled.has(text)))) continue;
    const look = await lookAt(io, edit);
    if (!looked(look)) continue;
    if (alreadyThere(look)) settled.add(edit as OlderText);
    else shown.push(look);
  }
  return shown;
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
    await removeOlderEdit(io.store, edit).catch(() => undefined);
    return { kind: "sent", path: edit.kind === "text" ? path : opensAfter(edit.op, sent.kind === "done" ? sent.to : undefined) };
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
