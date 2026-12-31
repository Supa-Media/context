import type { Seat } from "../../shared/src/areaLines.cjs";
import type { NoteEntry } from "../../shared/src/noteEntries.cjs";

export type Health = "ring" | "warn" | "neutral";
export type FileKind = "note" | "page" | "sheet" | "folder" | "file";

export declare function healthOf(seat: Seat, missed?: boolean): Health;
export declare function fileKind(entry: NoteEntry): FileKind;
export declare function kindCounts(files: readonly NoteEntry[]): string;
export declare function notesUnder(folder: string, notes: readonly { readonly path: string }[]): number;
