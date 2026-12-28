/**
 * Whether the note editor's new controls are on: Highlight on the bar, in the
 * Format menu and on its chord (SUPA-341).
 *
 * One value rather than an option on each surface, because the readers are not
 * one tree: CodeMirror's keymap and a table cell's key handler run outside
 * React, and on a phone they run inside the web view, which hears the answer
 * over the bridge (`note-ux`, `webview/guestExtras.ts`). `NoteEditor` asks
 * `useNoteUx.ts` and says so here. Off until it does.
 *
 * It goes when the iPhone app has the controls too: until then the web view
 * has to be told they are off.
 */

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
