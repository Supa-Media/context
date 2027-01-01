export interface NoteFileKind {
  type: string;
  stored: string;
  endings: string[];
}
export interface AttachedFile {
  leaf: string;
  name: string;
  picture: boolean;
}
export declare const MAX_NOTE_FILE_BYTES: number;
export declare const MAX_NOTE_PDF_BYTES: number;
export declare const NOTE_FILE_KINDS: readonly NoteFileKind[];
export declare function noteFileKind(leaf: unknown): NoteFileKind | null;
export declare function kindOfFileName(name: unknown): NoteFileKind | null;
export declare function embedName(name: unknown): string;
export declare function noteFileEmbed(leaf: string, name: string): string;
export declare function attachedOn(line: string): AttachedFile | null;
export declare function splitAttached(text: string): { text: string; files: AttachedFile[] };
