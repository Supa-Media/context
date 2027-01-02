import type { FolderListSource as Source, FolderNotes, Properties, PropertyValue } from "@context/sdk/folder";
export type { FileEntry, ListNote, PropertyValue } from "@context/sdk/folder";

export interface FolderListSource extends Source {
  loadAbouts?(folder: string): Promise<Pick<FolderNotes, "notes" | "complete"> | null>;
  setProperties?(path: string, changes: readonly (readonly [string, string | null])[], options: { create: true }): Promise<string | null>;
}

export interface ConsoleMember {
  readonly userId: string;
  readonly handle?: string;
  readonly name?: string;
}
export type OwnerSearch = (query: string, prefer: readonly string[]) => Promise<{
  readonly people: readonly { readonly value: string; readonly name?: string }[];
}>;

export function noteHeading(text: string): string | null;
export function noteProperties(text: string): Properties;
export function setNoteProperty(text: string, key: string, value: PropertyValue | null): { text: string } | { error: string };

export function announceBucketWrite(write: { workspaceId: string; path: string }): void;
export function useEntryMoves(): {
  moveEntry(move: { workspaceId: string; from: string; to: string }): Promise<unknown>;
  trashEntry(entry: { workspaceId: string; path: string }): Promise<unknown>;
};
