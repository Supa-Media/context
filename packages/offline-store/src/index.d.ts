export type SqlValue = string | number | null;

export interface SqlDriver {
  /** Run in order and answer each step's rows. Multiple steps share one transaction. A single step runs alone. */
  run(steps: readonly (readonly [string, readonly SqlValue[]])[]): Promise<Record<string, SqlValue>[][]>;
}

export const STATEMENTS: Readonly<Record<string, string>>;

type Scope = "private" | "team";
type Slot = "current" | "base" | "pictures" | "lists";

/** Which notes a screen is asking about. */
export type NotesAsk =
  /** In these folders: `deep` is how many folders further down, every one when left out. Files named in `fronts` count one deeper. */
  | { within: readonly { folder: string; deep?: number; fronts?: readonly string[] }[] }
  | { at: readonly string[] }
  /** Notes changed last: in `folder`, or anywhere but mail and the folder `without`. */
  | { newest: number; folder?: string; without?: string }
  /** Whose `type:` is this, in lower case. */
  | { typed: string }
  | { tagged: true }
  /** With words on this device that no fact has been written for, by path, past `after`. */
  | { unread: number; after?: string };

export function openSqlNotes(driver: SqlDriver, onDirty?: () => void, isDamaged?: (error: unknown) => boolean): Promise<{
  readonly kind: "files";
  readonly wholeFirst: true;
  tidy(): Promise<void>;
  readIndex(scope: Scope, ws: string): Promise<string | null>;
  /** As `readIndex`, with the notes directly in `folders` only, and `beneath`: `[the first note of a folder, inherited][]`. */
  readFolders(scope: Scope, ws: string, folders: readonly string[]): Promise<string | null>;
  /** Every note's path and every folder the list names, as `{ paths, folders: [path, visibility][], listedAt }`, the last null while the list is not whole. */
  readNames(scope: Scope, ws: string): Promise<string | null>;
  /** The notes asked about and what each says of itself, as `{ listedComplete: 0 | 1 | null, notes: [row, fact | null][] }`. */
  readNotes(scope: Scope, ws: string, ask: NotesAsk): Promise<string | null>;
  /** Notes that carry every word, each given as `[like pattern, glob pattern]`, among the next `limit` past `after`: `{ looked, encrypted, last: path | null, found: [path, etag, updatedAt | null, heading | null][] }`. */
  searchNotes(scope: Scope, ws: string, words: readonly (readonly [string, string])[], after: string, limit: number): Promise<string | null>;
  /** What notes say of themselves. One whose note has changed, gone or been sealed since is left out. */
  writeFacts(scope: Scope, ws: string, facts: readonly { path: string; etag: string; note: unknown }[]): Promise<void>;
  writeIndex(scope: Scope, ws: string, json: string): Promise<void>;
  applyIndex(scope: Scope, ws: string, put: readonly unknown[], remove: readonly string[], meta: string | null): Promise<boolean>;
  readBody(scope: Scope, ws: string, slot: Slot, path: string): Promise<string | null>;
  writeBody(scope: Scope, ws: string, slot: Slot, path: string, text: string): Promise<void>;
  removeBody(scope: Scope, ws: string, slot: Slot, path: string): Promise<void>;
  readNote(scope: Scope, ws: string, path: string): Promise<{ entry: unknown; text: string } | null>;
  roots(): Promise<{ scope: Scope; workspaceId: string }[]>;
  forgetWorkspace(ws: string): Promise<void>;
  clearAll(): Promise<void>;
}>;
