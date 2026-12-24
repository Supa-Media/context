/**
 * Whether the note editor's new controls are on: Highlight on the bar, in the
 * Format menu and on its chord (SUPA-341).
 *
 * One value rather than an option on each surface, because the readers are not
 * one tree: CodeMirror's keymap and a table cell's key handler run outside
 * React, and on a phone they run inside the web view, which hears the answer
 * over the bridge (`note-ux`, `webview/guestExtras.ts`). `NoteEditor` reads
 * the person's flag and says so here. Off until it does.
 *
 * It goes with the flag: launching deletes this file and keeps the controls.
 */

export const NOTE_UX_FLAG = "notes.editor-ux";

let on = false;
const listeners = new Set<() => void>();

export function noteUxOn(): boolean {
  return on;
}

export function setNoteUx(next: boolean): void {
  if (next === on) return;
  on = next;
  for (const listener of [...listeners]) listener();
}

export function subscribeNoteUx(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
