/** Types for `noteRunFacts.cjs`; see that file. */

export interface SheetCell {
  row: number;
  column: string;
}

export interface RunBody {
  workspace: string;
  noteId: string | undefined;
  path: string;
  thread: string;
  anchor: { text: string; before: string; after: string };
  ask: string;
  history: { who: string; body: string }[];
  pending: string | null;
  cell: SheetCell | null;
}

export interface NoteAsRead {
  note: string;
  audience: string;
  noteId: string | null;
}

export declare const MAX_COLUMN_CHARS: number;
export declare function isSheetCell(value: unknown): value is SheetCell;
export declare function parseRunBody(body: unknown): RunBody | { error: string };
export declare function targetOf(session: unknown, workspace: string): { workspaceId: string; context: string | undefined } | null;
export declare function readNoteAs(dispatch: (name: string, args: object) => Promise<unknown>, path: string, context: string | undefined): Promise<NoteAsRead | null>;
export declare function logKeyOf(note: { noteId?: string | null } | null, path: string): Promise<string>;
export declare function isLogKey(key: unknown): key is string;
