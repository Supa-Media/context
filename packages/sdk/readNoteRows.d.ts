import type { NoteQueryInput, NotePage, NoteRow } from "./data.js";

export type ReadLimits = Partial<Record<"attempts" | "rows" | "bytes" | "retries" | "restarts", number>>;
export type ReadBudget = Readonly<{
  attempt(): void;
  account(rows: readonly unknown[], response?: unknown): void;
  retry(): boolean;
  restart(): boolean;
}>;
export function createReadBudget(limits?: ReadLimits): ReadBudget;
export function isNoteRowPath(path: string, folder: string): boolean;
export function readNoteRows(
  queryPage: (input: NoteQueryInput) => Promise<NotePage>,
  input: Omit<NoteQueryInput, "cursor" | "aggregate">,
  budget?: ReadBudget,
): Promise<NoteRow[]>;
