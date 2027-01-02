/**
 * `bundledApps.ts` in a console built without its apps: the Projects folder is its ordinary files.
 * `scripts/without-app.mjs` puts this in that file's place.
 */
import { readNoteRows } from "@context/sdk/data";
import type { FolderAppReads } from "@context/sdk/folder";
import type { AppPresentation } from "@context/sdk/ui";

export const folderPresentation: AppPresentation | null = null;
export const areasPresentation: AppPresentation | null = null;
export const organizationPresentation: AppPresentation | null = null;
export const botsPresentation: AppPresentation | null = null;
export const mailPresentation: AppPresentation | null = null;
export const recordingPresentation: AppPresentation | null = null;

/** No app keeps an index of the workspace, so the server isn't asked. Empty, and not `null`: that says it could not be read. */
export async function readFolderIndex(
  _send: (path: string, request: object) => Promise<{ status: number; body: unknown } | null>,
): Promise<unknown[] | null> {
  return [];
}

export const folderReads: FolderAppReads = {
  readDirectory: (query, folder) => readNoteRows(query, { folder, limit: 100 }),
  index: { named: () => {}, forget: () => {} },
};
