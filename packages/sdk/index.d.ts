export * from "./data.js";
export { readFolderDirectory } from "./noteDirectory.js";
export type DirectoryRow = {
  noteId?: string; path: string; properties: Record<string, string | string[]>;
  heading: string | null; tasks?: { open: number; done: number };
};
export function readNoteDirectory(
  readPage: (request: { folder: ""; subfolders: true; cursor?: string }) => Promise<{
    available: boolean; notes: { path: string; props: string; noteId?: string }[]; missing: string[]; cursor: string | null;
  }>,
  include?: (path: string, properties: DirectoryRow["properties"]) => boolean,
): Promise<{ rows: DirectoryRow[]; complete: boolean }>;
export { createRecordingSDK } from "@context/recordings";
export type { Recording, RecordingSDK, RecordingSession, RecordingEvent, RecordingHost, RecordingOptions, TranscriptSegment, TranscriptStore, CloudPolicy, Source } from "@context/recordings";
