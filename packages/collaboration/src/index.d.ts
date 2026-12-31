export interface StoredObject {
  etag: string;
  text(): Promise<string>;
}

export interface ContextStore {
  capabilities?: {
    conditionalWrite?: boolean;
    conditionalCreate?: boolean;
    conditionalDelete?: boolean;
  };
  get(path: string): Promise<StoredObject | null>;
  put(
    path: string,
    value: string | Uint8Array | ArrayBuffer,
    options?: { onlyIf?: { etagMatches?: string; absent?: boolean } },
  ): Promise<{ etag: string } | null>;
  delete?(path: string, options?: { onlyIf?: { etagMatches?: string } }): Promise<void | null>;
  /** The note id of the live row at `path`, in a keyed workspace (`notes-by-id.md`); absent elsewhere. */
  noteIdAt?(path: string): Promise<string | null>;
  list?(options?: { prefix?: string; cursor?: string; limit?: number }): Promise<{
    objects: Array<{ key: string; etag?: string }>;
    truncated?: boolean;
    cursor?: string;
  }>;
}

export interface DocumentResult {
  documentId: string;
  /** Base64 encoding of the raw Yjs update for the complete document state. */
  update: string;
  text: string;
  etag: string;
  /** Provider object version corresponding to this acknowledged text. */
  rawEtag: string;
  /** The Markdown etag from before the document started, present while nothing has changed since. */
  unchangedMarkdownEtag?: string;
  /** False means the update is durably retained but waiting for Yjs dependencies. */
  applied?: boolean;
  pendingDependencies?: boolean;
}

export interface CommitUpdateInput {
  documentId: string;
  update: string;
}

export interface ReplaceTextInput {
  documentId?: string;
  expectedEtag: string;
  text: string;
  /** Refuse with `CONFLICT` unless `expectedEtag` is the current version. */
  onlyCurrent?: boolean;
  /** The sender has seen nothing the document gained since the base, so none of it is its own typing. */
  unseen?: boolean;
}

export interface SealDocumentInput {
  /** Exact collaboration revision etag being sealed. */
  expectedEtag: string;
  /** The complete encrypted Markdown envelope; plaintext is never accepted. */
  text: string;
  documentId?: string;
}

export interface SealDocumentResult {
  documentId: string;
  generation: string;
  sealed: true;
  etag: string;
}

export interface MoveResult extends DocumentResult {
  from: string;
  to: string;
}

export interface TombstoneResult {
  documentId: string;
  generation: string;
  deleted: true;
}

export interface LifecycleOptions {
  expectedEtag?: string;
  permanent?: boolean;
  /** Internal file operations only: admit the existing .context/trash layout. */
  internalTrash?: boolean;
}

export class CollaborationError extends Error {
  readonly code: string;
}

export function supported(store: ContextStore | unknown): boolean;
export function eligible(path: string, text?: string): boolean;
/** Whether `etag` names the document's current version (its etag, or its unchanged Markdown etag). */
export function isCurrentEtag(document: DocumentResult, etag: string | undefined): boolean;
export function readDocument(store: ContextStore, path: string): Promise<DocumentResult>;
/** The document when the path already has collaboration state; `null`, creating nothing, when it has none. */
export function readDocumentIfStarted(store: ContextStore, path: string): Promise<DocumentResult | null>;
/** Whether `path` has a collaboration document (a head, live or deleted). */
export function documentStarted(store: ContextStore, path: string): Promise<boolean>;
export function commitUpdate(store: ContextStore, path: string, input: CommitUpdateInput): Promise<DocumentResult>;
export function replaceText(store: ContextStore, path: string, input: ReplaceTextInput): Promise<DocumentResult>;
export function sealDocument(store: ContextStore, path: string, input: SealDocumentInput): Promise<SealDocumentResult>;
export function moveDocument(store: ContextStore, from: string, to: string, options?: LifecycleOptions): Promise<MoveResult>;
export function tombstoneDocument(store: ContextStore, path: string, options?: LifecycleOptions): Promise<TombstoneResult>;
export function restoreDocument(store: ContextStore, path: string, options?: LifecycleOptions): Promise<DocumentResult>;

/** What a keyed rename did: the document it carried, or why it did nothing. */
export interface RenameResult {
  renamed: boolean;
  reason?: "no_document" | "already" | "not_active";
  documentId?: string;
  generation?: string;
}

/**
 * Carry a note's collaboration heads and state from `from` to `to` after its
 * row moved in a keyed workspace. Reads and writes no Markdown. With
 * `internalTrash`, either end may be a trash location, for a row trash or restore.
 */
export function renameDocument(
  store: ContextStore,
  from: string,
  to: string,
  options?: { internalTrash?: boolean },
): Promise<RenameResult>;

/**
 * Erase the collaboration history of the note whose trash name is `path`, when
 * the trash is emptied in a keyed workspace: its document state, revisions,
 * journals and the head at `path`. Reads and writes no Markdown.
 */
/** `noteId`: the id the trashed note's row had, so its head filed by id is erased too. `path` may be null then. */
export function eraseDocument(
  store: ContextStore,
  path: string | null,
  options?: { noteId?: string },
): Promise<{ erased: boolean; documentId?: string }>;
/**
 * Purge a live note's editing history (its kept versions, its document state and head), leaving its Markdown as it
 * is: the next edit starts a new document from that Markdown. `purged: false` when nothing has edited it together.
 */
export function purgeHistory(
  store: ContextStore,
  path: string,
): Promise<{ purged: false } | { purged: true; documentId: string; removed: number }>;
export interface NoteVersion {
  revision: string;
  /** The version's etag (`c2.<document>.<revision>`). */
  etag: string;
  text: string;
  /** When it was saved (ms), or `null` when its marker predates that. */
  at: number | null;
  current: boolean;
}
/** A note's recent versions as text, newest first, or `null` when nothing has edited it through the engine. Reads only. */
export function noteVersions(
  store: ContextStore,
  path: string,
): Promise<{ documentId: string; versions: NoteVersion[] } | null>;
/** The note id a document was made for, or `null` when nothing records it. */
export function noteOfDocument(store: ContextStore, documentId: string): Promise<string | null>;
/** File one page of the bucket's path heads by note id (the backfill). */
export function fileHeadsByNote(
  store: ContextStore,
  options?: { cursor?: string; limit?: number },
): Promise<{ cursor: string | null; done: boolean; filed: number; left: number }>;
/** Whether `path` still holds a live head filed at the name (before heads were filed by note id). One read. */
export function pathHeadLive(store: ContextStore, path: string): Promise<boolean>;

/** A note on the computer that keeps it, as `engine/src/together.rs` answers. */
export interface OneNote {
  node: OneNoteNode;
  markdown: string;
  from: number;
  record: string | null;
}
export interface OneNoteNode { id: string; path: string; kind: string; version: number; editable?: boolean }
export interface OneNoteChange { id: string; expected: number; from: number; etag: string; document: string; record: string; markdown?: string }
export interface OneNoteWhich { id?: string; path?: string; document?: string }
/** How to ask that computer. `save` answers null where the note changed since it was read. */
export interface OneNoteDoor {
  read(which: OneNoteWhich): Promise<OneNote>;
  save(change: OneNoteChange): Promise<OneNoteNode | null>;
}
/** `before`: the words this replaced, when it changed any. */
export interface OneNoteResult { node: OneNoteNode; result: DocumentResult; before?: string }
export function readOneNote(door: OneNoteDoor, which: OneNoteWhich): Promise<OneNoteResult>;
export function commitOneNote(door: OneNoteDoor, which: OneNoteWhich, input: CommitUpdateInput): Promise<OneNoteResult>;
export function replaceOneNote(door: OneNoteDoor, which: OneNoteWhich, input: ReplaceTextInput): Promise<OneNoteResult>;
/** What `/collaboration` takes, answered for a note on the computer behind `door`. */
export interface OneNoteAsk { path: string; documentId?: string; update?: string; replacement?: { expectedEtag: string; text: string; unseen?: boolean } }
export function answerOneNote(door: OneNoteDoor, asked: OneNoteAsk): Promise<OneNoteResult>;
