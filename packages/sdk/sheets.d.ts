import type { AppSheet } from "./app.js";

/** One row in the app's own columns. A column its file lacks is left out. */
export type SheetRow = Readonly<{ id: string; line: number; values: Readonly<Record<string, string>> }>;
export type ReadSheet = Readonly<{
  rows: readonly SheetRow[];
  bad: readonly Readonly<{ line: number; id: string; why: string; empty?: true }>[];
  missing: readonly string[];
  whole: boolean;
}>;

export const INDEXED_ROWS: number;
export const INDEXED_BYTES: number;
export function isDeclaredFile(sheet: AppSheet, path: unknown): boolean;
export function readDeclared(sheet: AppSheet, text: string): ReadSheet;
export function withRowIds(sheet: AppSheet, before: string | null, text: string, make?: () => string): string;
export function rowChanges(before: readonly SheetRow[], after: readonly SheetRow[]): {
  added: SheetRow[];
  changed: { before: SheetRow; after: SheetRow }[];
  removed: SheetRow[];
};
export function sheetSaveProblem(sheet: AppSheet, previous: string | null, next: string, appName: string, how?: { typing?: boolean }): string | null;
