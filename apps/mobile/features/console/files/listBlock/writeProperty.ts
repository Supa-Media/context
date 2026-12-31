/**
 * One property of one note, changed from a list: read the note, change that
 * frontmatter line with the SDK, write it back against the version read.
 * Compare the value the menu showed before the first write. If the note
 * moves on during the save, retry once only for an unrelated change.
 *
 * Every refusal comes back as a sentence for the menu, never as a throw.
 *
 * With `create`, a note that is not there is written new — the frontmatter
 * and nothing else — by the ordinary create: no version, which the server
 * refuses if a note appeared at that path meanwhile, and that refusal is a
 * conflict like any other, so the note that appeared is read and changed
 * rather than replaced. A folder page uses it to give a folder its first
 * property (`folderPage/`); a list only ever edits notes it has listed.
 *
 * `visibility` is refused before anything is read, whoever asks, and so is a
 * website page's `folder:`, which publishes that folder on the site (see
 * `writable.ts` for both). This is the one road every list and folder page
 * write takes, so the refusal lives here and not only in the surfaces — a
 * surface that offers a key this refuses is a menu that cannot work, and a
 * surface nobody taught is a key written without one.
 */

import type { ListNote } from "./model";
import { setNoteProperty } from "../../../../../mcp/src/lists.js";
import { noteProperties, propertyEdit } from "@context/sdk/operations";
import { toFileError } from "../browser/errors";
import { isWritableProperty, whyNotWritable } from "./writable";

export interface NoteReadWrite {
  read(path: string): Promise<{ text: string; etag: string; rawEtag?: string; noteId?: string; encrypted?: boolean; readOnly?: boolean }>;
  /** `expectedEtag` undefined is a create, refused if the note exists. */
  write(path: string, text: string, expectedEtag: string | undefined, onlyCurrent?: true, expectedNoteId?: string): Promise<unknown>;
}

const ATTEMPTS = 2;

/** A frontmatter value a list or folder page writes: text, a list of words, or null to clear. */
export type PropertyWriteValue = string | readonly string[] | null;

export async function writeNoteProperty(
  io: NoteReadWrite,
  path: string,
  key: string,
  value: PropertyWriteValue,
  options: { create?: boolean; displayedEtag?: string; noteId?: string } = {},
  seen?: ListNote["properties"],
): Promise<string | null> {
  return writeNoteProperties(io, path, [[key, value]], options, seen);
}

/**
 * Several properties of one note in one write — a folder's status list is
 * three keys, and three writes could land two of them. Each is changed with
 * `setNoteProperty` in turn on the same text, so every refusal and the
 * read-back check still apply, and any refusal writes nothing.
 */
export async function writeNoteProperties(
  io: NoteReadWrite,
  path: string,
  changes: readonly (readonly [string, PropertyWriteValue])[],
  options: { create?: boolean; displayedEtag?: string; noteId?: string } = {},
  seen?: ListNote["properties"],
): Promise<string | null> {
  const refused = changes.find(([key]) => !isWritableProperty(key));
  if (refused !== undefined) return whyNotWritable(refused[0]);
  // Only a list block supplies the raw cell that opened its menu. Folder
  // commands can create, move and undo notes. Keep their existing writer
  // until a command can carry its own before and after values.
  if (seen === undefined) {
    return rewriteNote(io, path, (text) => {
      for (const [key, value] of changes) {
        const changed = setNoteProperty(text, key, value) as { text: string } | { error: string };
        if ("error" in changed) return changed;
        text = changed.text;
      }
      return { text };
    }, options.noteId ? { ...options, onlyCurrent: true } : options);
  }
  if (options.create || changes.length !== 1 || Array.isArray(changes[0][1])) return "Edit one existing cell at a time.";
  const [key, desired] = changes[0];
  return rewriteNote(io, path, (text) => {
    const current = noteProperties(text);
    if (typeof seen.id === "string" && seen.id !== current.id) {
      return { error: "the note at this path changed. Reopen it and try again" };
    }
    if (Array.isArray(seen[key]) || Array.isArray(current[key])) {
      return { error: "edit that list in the note" };
    }
    const now = current[key] ?? null;
    if (now !== (seen[key] ?? null) && now !== desired) {
      return { error: "the property changed while you were editing. Check its value and try again" };
    }
    if (!options.displayedEtag) {
      return { error: "refresh the list to verify this note before editing" };
    }
    return propertyEdit.apply(text, changes);
  }, { onlyCurrent: true, displayedEtag: options.displayedEtag, noteId: options.noteId });
}

/**
 * The road under every list and folder page write: read the note, apply
 * `change` to its text, write it back against the version read, and read
 * again once if it moved on meanwhile — `change` is the same edit on either
 * version. A folder page's lede (`folderPage/lede.ts`) takes it too.
 */
export async function rewriteNote(
  io: NoteReadWrite,
  path: string,
  change: (text: string) => { text: string } | { error: string },
  options: { create?: boolean; onlyCurrent?: true; displayedEtag?: string; noteId?: string } = {},
): Promise<string | null> {
  let previousVersion: string | undefined;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    let note: { text: string; etag: string | undefined; rawEtag?: string; noteId?: string; encrypted?: boolean; readOnly?: boolean };
    try {
      note = await io.read(path);
    } catch (error) {
      if (options.create !== true || toFileError(error).code !== "FILE_NOT_FOUND") return "That note could not be opened.";
      note = { text: "", etag: undefined };
    }
    if (note.encrypted === true) return "That note is encrypted, so it can only be changed from inside it.";
    if (note.readOnly === true) return "You can read that note but not change it.";
    // A matching path, raw version or project label can belong to a replacement.
    // The same workspace note ID must survive both the first read and any retry.
    if (options.onlyCurrent && !propertyEdit.sameNote(options.noteId, note.noteId)) {
      return "The note changed. Refresh the list and try again.";
    }
    // The listing carries the stored object's version. A collaborative
    // save instead takes the document version from this read.
    if (attempt === 1 && options.displayedEtag && options.displayedEtag !== (note.rawEtag ?? note.etag)) {
      return "The note changed. Refresh the list and try again.";
    }
    // A new note can occupy this path after a move. Retry only with the
    // same collaboration document, or an identical opaque version.
    if (options.onlyCurrent && previousVersion && previousVersion !== note.etag) {
      const document = /^c2\.[^.]+\./.exec(previousVersion)?.[0];
      if (!document || !note.etag?.startsWith(document)) return "The note changed. Reopen it and try again.";
    }
    previousVersion = note.etag;
    const changed = change(note.text);
    if ("error" in changed) return `That can’t be saved: ${changed.error}.`;
    const text = changed.text;
    if (text === note.text) return null;
    try {
      await io.write(path, text, note.etag, options.onlyCurrent, options.noteId);
      return null;
    } catch (error) {
      const { code, message } = toFileError(error);
      if (code === "WRITE_BUDGET_EXCEEDED") return message;
      if (code === "CONFLICT" && attempt < ATTEMPTS) continue;
      if (code === "CONFLICT") return "That note is changing right now. Try again in a moment.";
      if (code === "NOTE_ENCRYPTED") return "That note is encrypted, so it can only be changed from inside it.";
      // A person's words about a refusal (a seat, a memo, a position's record), never a generic fault.
      if (code === "SEAT_READ_ONLY" || code === "MAIL_READ_ONLY" || code === "POSITION_READ_ONLY") {
        return message !== "" ? message : "That change could not be saved.";
      }
      return "That change could not be saved.";
    }
  }
  return "That change could not be saved.";
}
