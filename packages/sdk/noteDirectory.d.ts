export { readNoteDirectory, type DirectoryRow } from "./index.js";

/** A bounded indexed directory, including descendants. Use queryNotes for a single folder's table. */
export function readFolderDirectory(
  folder: string,
  readPage: (request: { folder: string; subfolders: true; cursor?: string }) => Promise<unknown>,
): Promise<null | {
  notes: { path: string; props: string; size?: number; updatedAt?: number }[];
  missing: number;
  truncated: boolean;
}>;
