/**
 * What an app reads a folder's notes with, supplied by the host. It holds nothing that draws: that is `./parts`.
 *
 * A note here is what the reader may already open: the host checks who may see it before an app is handed it. Nothing
 * here writes. An app is handed the page's own writes as callbacks (`FolderAppViews`, `./app.d.ts`).
 */
import type { NotePage, NoteQueryInput } from "../data.js";

export * from "./app.js";

/* ------------------------------ notes ------------------------------ */

export type PropertyValue = string | readonly string[];
/** A note's front matter. */
export type Properties = Readonly<Record<string, PropertyValue>>;

/** The CSV sheet that governs a note, as the workspace's index tells it. */
export interface IndexedLifecycle {
  readonly path: string;
  readonly own: boolean;
  readonly etag: string | null;
  readonly sealed?: boolean;
  readonly text: string | null;
}

export interface ListNote {
  readonly rawEtag?: string;
  readonly noteId?: string;
  readonly path: string;
  readonly updatedAt?: number;
  readonly lifecycle?: IndexedLifecycle;
  readonly properties: Properties;
  readonly inlineTags?: readonly string[];
  readonly heading?: string | null;
  readonly lede?: string | null;
  readonly tasks?: { readonly open: number; readonly done: number };
  readonly text?: string;
}

/** What one read of a folder came back as. */
export interface FolderNotes {
  readonly notes: readonly ListNote[];
  readonly sheets?: readonly { readonly path: string; readonly text: string | null; readonly indexed?: true; readonly etag?: string }[];
  readonly complete: boolean;
  readonly missing?: readonly string[];
}

/** Where a page's notes come from. Every read is made as the reader, and an optional one is absent where the host has no way to make it. */
export interface FolderListSource {
  isOffline?(): boolean;
  queryNotes?(input: NoteQueryInput): Promise<NotePage>;
  readonly tabKey?: string;
  load(folder: string, subfolders: boolean, depth?: number): Promise<FolderNotes | null>;
  /** The app's notes wherever they sit in the workspace; null where the server will not say. */
  loadProjects?(): Promise<readonly ListNote[] | null>;
  /** Heard on every change to the workspace's notes. */
  subscribe?(listener: () => void): () => void;
  readBody?(path: string): Promise<{ text: string; encrypted: boolean } | null>;
}

/** Whether a read was refused or hit a limit, so nothing more should be asked for. A lost connection is neither. */
export function stopsRead(error: unknown): boolean;
/** What a thrown thing may say to the person looking at the screen, else `fallback`. */
export function errorWords(error: unknown, fallback: string): string;

/* ------------------------------ paths ------------------------------ */

export function baseName(path: string): string;
export function parentPath(path: string): string;
/** The names a folder's own note can have, first choice first. */
export const FRONT_NOTES: readonly string[];
/** Whether a value is an id the workspace gives a note, `SUPA-12`. */
export function isWorkspaceId(value: unknown): boolean;
/** Where the reader's Archive and Areas folders are now, whatever they are called. */
export function archiveFolderNow(): string;
export function areasFolderNow(): string;

/** An `area:` line as compared. */
export function areaKey(value: string): string;
/** The area a note says it serves; "No area" for one in progress that names none. */
export function areaTag(properties: Readonly<Record<string, unknown>>, tone: string | null): { folder: string | null; label: string } | undefined;

/* ------------------------------ rows ------------------------------ */

export type Priority = 0 | 1 | 2 | 3 | 4;

/** One row of a folder page: a note, or a folder told by its own note. */
export interface FolderItem {
  /** The note a property write goes to, and whether writing creates it. */
  readonly target: string;
  readonly creates: boolean;
  readonly title: string | null;
  readonly heading?: string | null;
  readonly properties: Properties;
  readonly inlineTags?: readonly string[];
  readonly lede: string | null;
  readonly updatedAt: number | null;
  readonly path: string;
  readonly kind: "folder" | "note";
  readonly label: string;
  readonly status: string;
  readonly noted: boolean;
  readonly priority: Priority | null;
  readonly progress: { readonly done: number; readonly total: number } | null;
}

export interface FolderGroup {
  readonly value: string;
  readonly label: string;
  readonly items: readonly FolderItem[];
}

export type StatusGroup = "not-started" | "in-progress" | "done";
/** Board columns under one head. */
export interface StatusBand {
  readonly group: StatusGroup | null;
  readonly label: string;
  readonly columns: readonly FolderGroup[];
}

/** Which group a status word is in, by the workspace's ordinary list; null for a word it does not place. */
export function statusGroupOf(status: string): StatusGroup | null;

export interface ItemEntry {
  readonly kind: "file" | "folder";
  readonly path: string;
  readonly name: string;
  readonly updatedAt?: number;
}
export function folderItems(folder: string, entries: readonly ItemEntry[], notes: readonly ListNote[]): { items: FolderItem[]; skipped: number };

export function ownersOf(properties: Properties): string[];
export function assigneeOf(properties: Properties): string | undefined;
export function priorityOf(properties: Properties): Priority | null;
export function priorityWord(priority: Priority | null): string;
export function comparePriority(a: Priority | null, b: Priority | null): number;
/** One group per first owner, biggest first and nobody's last. */
export function groupByOwner<T extends { readonly properties: Properties }>(items: readonly T[]): { readonly owner: string | null; readonly items: readonly T[] }[];
/** How a name written in a note is compared with another. */
export function nameKey(name: string): string;

/* ------------------------------ note text ------------------------------ */

/** A note's or a sheet's words, as far as the page has them. */
export type NoteBody =
  | { readonly kind: "loading" }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "locked" }
  | { readonly kind: "missing" }
  | { readonly kind: "none" };

/** How one folder read is scheduled: the page being opened goes before read-ahead preloads. */
export interface FolderReadOptions {
  readonly priority?: "page" | "readAhead";
  readonly epoch?: number;
  readonly signal?: AbortSignal;
}
/** Whether a read was cancelled or superseded before it could answer; callers ignore it rather than clearing what they draw. */
export function isReadCancelled(error: unknown): boolean;
/** What the page already holds of a note, without a read. */
export function cachedBody(source: FolderListSource | undefined, path: string): NoteBody | undefined;
/** The note's words, from what is held unless `fresh`. */
export function readAbout(source: FolderListSource, path: string, fresh?: boolean, options?: FolderReadOptions): Promise<NoteBody>;
/** Counts what has been kept, so a reader can tell a note kept since a change from an older one. */
export function bodyClock(): number;
export function bodyKeptAt(source: FolderListSource | undefined, path: string): number;
/** Resolves once no folder read is on its way. */
export function folderReadsSettled(source: FolderListSource): Promise<void>;
/** Heard whenever something is kept, with a count to draw from; `pageCacheGeneration` changes when the reader signs out. */
export function subscribePageCache(listener: () => void): () => void;
export function pageCacheVersion(): number;
export function pageCacheGeneration(): number;
/** Tells everyone listening that an app's own answers changed. */
export function rememberedElsewhere(): void;

/* ------------------------------ what a page shows ------------------------------ */

/** Whose face to draw. Made by `faceFor`. */
export type Face =
  | { readonly kind: "person"; readonly name: string }
  | { readonly kind: "agent"; readonly picture?: { readonly key: string; readonly read: () => Promise<string | null>; readonly kept?: () => Promise<string | null> }; readonly name?: string }
  | { readonly kind: "claude"; readonly owner: string | null }
  | { readonly kind: "context" }
  | { readonly kind: "bot"; readonly name: string; readonly src: string | null }
  | { readonly kind: "helper"; readonly helper: string; readonly via: Face }
  | { readonly kind: "nobody" };

/** How the page's owners are shown. */
export interface OwnerWords {
  readonly label?: (value: string) => string;
}
export function ownerLabel(owners: OwnerWords | undefined, value: string): string;

/** A row of the reader's file list. */
export interface FileEntry extends ItemEntry {
  readonly visibility: "private" | "team" | `@${string}`;
  readonly inherited: "private" | "team" | `@${string}`;
  readonly exception: boolean;
  readonly readOnly: boolean;
}
