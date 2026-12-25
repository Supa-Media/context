/**
 * Whether the heading, checkbox and link keys are on (`noteShortcuts.ts`,
 * SUPA-344).
 *
 * One value rather than an option on each surface, for `noteUx.ts`'s reason:
 * the keymap and the right-click listener run outside React. `NoteEditor` reads
 * the person's flag and says so here. In a file of its own because `NoteEditor`
 * is the phone's too, and CodeMirror stays out of the phone app's bundle.
 *
 * It goes with the flag: launching deletes this file and keeps the keys.
 */

export const NOTE_SHORTCUTS_FLAG = "notes.format-shortcuts";

let on = false;

export function noteShortcutsOn(): boolean {
  return on;
}

export function setNoteShortcuts(next: boolean): void {
  on = next;
}
