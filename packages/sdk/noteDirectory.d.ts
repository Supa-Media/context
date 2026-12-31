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

type Visibility = "private" | "team" | `@${string}`;
export function readFolderListing(
  folder: string,
  send: (request: { folder: string }) => Promise<{ status: number; body: unknown } | null>,
): Promise<null | {
  kind: "listing"; path: string; folderDefault: Visibility; manifestUsable: true; truncated: boolean; role?: string; sort?: string; carriedFrom?: string;
  entries: Array<{
    kind: "file" | "folder"; path: string; name: string; visibility: Visibility; inherited: Visibility;
    exception: boolean; readOnly: boolean; size?: number; updatedAt?: number;
    role?: string; order?: number; createdAt?: number; sort?: string; archiveOf?: string;
  }>;
}>;
