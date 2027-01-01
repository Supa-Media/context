/**
 * The Work page's list: its rows from one query and its front notes by name, from the server or this phone's copy.
 */
import type { DeviceReads } from "../../../offline/deviceQuery";
import { refusesOpen } from "../browser/errors";
import { isReadCancelled, type FolderReadOptions } from "../folderReadQueue";
import type { ListNote } from "../listBlock/model";
import { appReads } from "./appHost/appReads";
import type { FolderRead } from "./pageCache";

/** Every folder above `folder`, nearest first, and the workspace root last. */
export function ancestorsOf(folder: string): string[] {
  if (folder === "") return [];
  const out: string[] = [];
  let at = folder;
  while (at.includes("/")) {
    at = at.slice(0, at.lastIndexOf("/"));
    out.push(at);
  }
  out.push("");
  return out;
}

// The Work reader reports errors before a cancelled queue waiter can hide them.
// Ordinary sources ignore the optional callback and reject their promise.
export type FrontReader = (
  folders: readonly string[], options: FolderReadOptions, onFailure: (error: unknown) => void,
) => Promise<readonly ListNote[]>;

export function refused(error: unknown): boolean {
  return !isReadCancelled(error) &&
    (refusesOpen(error) || (error instanceof Error && error.message === "folder_query_refused"));
}

export function directoryPage(rows: readonly ListNote[], fronts: readonly ListNote[]): FolderRead {
  // A root README can occur in both results. Keep its full status
  // definitions and the identity returned by the directory query.
  const byPath = new Map<string, ListNote>(rows.map(row => [row.path, row]));
  for (const note of fronts) {
    const row = byPath.get(note.path);
    if (row && note.noteId && row.noteId !== note.noteId) throw new Error("retry_query");
    byPath.set(note.path, row ? { ...note, noteId: row.noteId } : note);
  }
  return { notes: [...byPath.values()], complete: true, directoryOnly: true };
}

/** `folder` as this phone holds it, or null where its copy is not whole. */
export async function deviceDirectory(onDevice: DeviceReads, folder: string, folders: readonly string[]): Promise<FolderRead | null> {
  const [rows, fronts] = await Promise.all([
    appReads.readDirectory(async input => {
      const page = await onDevice.queryNotes(input);
      if (!page) throw new Error("note_query_unavailable");
      return page;
    }, folder),
    onDevice.loadFront(folders),
  ]);
  return fronts === null ? null : directoryPage(rows, fronts);
}
