/** Types for `noteEntries.cjs`; see that file for the reasons. */

export interface NoteEntry {
  readonly kind: "file" | "folder";
  readonly path: string;
  readonly name: string;
  readonly updatedAt?: number;
}

export declare function entriesIn(folder: string, notes: readonly { readonly path: string; readonly updatedAt?: number }[]): NoteEntry[];
