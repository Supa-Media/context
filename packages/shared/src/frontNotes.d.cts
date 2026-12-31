/** The names of the note that speaks for a folder, first one present wins. */
export const FRONT_NOTES: readonly string[];
/** Whether a file's name alone is one a folder's front note may have. */
export function isFrontName(name: string): boolean;
/** The paths a folder's front note may be at, in the order they win. */
export function frontNoteCandidates(folder: string): string[];
/** Of the notes that exist in one folder, its front note, or null. */
export function frontNoteOf(paths: string[]): string | null;
/** What a note stands for: a front note's folder, else the note itself. */
export function frontNoteHome(path: string): string;
