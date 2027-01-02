export type SqlValue = string | number | null;

export interface SqlDriver {
  /** Run in order and answer each step's rows. Multiple steps share one transaction. A single step runs alone. */
  run(steps: readonly (readonly [string, readonly SqlValue[]])[]): Promise<Record<string, SqlValue>[][]>;
}

export const STATEMENTS: Readonly<Record<string, string>>;

type Scope = "private" | "team";
type Slot = "current" | "base" | "pictures" | "lists";

export function openSqlNotes(driver: SqlDriver, onDirty?: () => void, isDamaged?: (error: unknown) => boolean): Promise<{
  readonly kind: "files";
  readonly wholeFirst: true;
  tidy(): Promise<void>;
  readIndex(scope: Scope, ws: string): Promise<string | null>;
  /** As `readIndex`, with the notes directly in `folders` only, and `beneath`: `[the first note of a folder, inherited][]`. */
  readFolders(scope: Scope, ws: string, folders: readonly string[]): Promise<string | null>;
  /** Every note's path and every folder the list names, as `{ paths, folders: [path, visibility][], listedAt }`, the last null while the list is not whole. */
  readNames(scope: Scope, ws: string): Promise<string | null>;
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
