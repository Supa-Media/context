/** The same note and version travel from a conversation read to its conditional save. */
import type { ReactNode } from "react";
import type { PropertyChanges } from "@context/sdk/data";
import type { FolderListSource as FolderReads } from "@context/sdk/folder";
import type { useNoteComments } from "./comments";
import type { Presence } from "./people";

export type { PropertyChanges };
export type { ListNote } from "@context/sdk/folder";

/** A bot's card can only be changed when the workspace supplies a writer. */
export interface FolderListSource extends FolderReads {
  setProperties?(path: string, changes: PropertyChanges): Promise<string | null>;
}

export type Visibility = "private" | "team" | `@${string}`;
export function isListToken(visibility: Visibility): boolean;
interface Read {
  text: string;
  etag: string;
  readOnly: boolean;
  encrypted?: boolean;
  visibility?: string;
  exception?: boolean;
}
interface Address { workspaceId: string; path: string }
export function useReadNote(): (note: Address) => Promise<Read>;
/** Omit the version only when creating a new note. */
export function useWriteNote(): (note: Address & { text: string; expectedEtag?: string }) => Promise<unknown>;
export function useReadPicture(): (workspaceId: string, notePath: string, leaf: string) => Promise<string | null>;
export function dataUrlFor(bytes: ArrayBuffer, contentType: string): string;
export const NOT_SERVED_RETRY_MS: number;
export function backoffMs(failures: number): number;

/** The editor keeps the draft and its saved version together, including through conflicts. */
interface State {
  status: "empty" | "clean" | "dirty" | "saving" | "saved" | "queued" | "conflict" | "error";
  path: string | null;
  draft: string;
  baseline: string;
  etag: string | null;
  readOnly: boolean;
  encrypted: boolean;
  visibility: Visibility;
  inherited: Visibility;
  exception: boolean;
}
type Submission = { formId: string; values: readonly { field: string; value: string }[] };
type ResponseId = { formId: string; responseId: string };
type Outcome = { ok: boolean; message: string };

/** The page passes these actions through to the shared editor without taking over the save. */
export interface NoteEditorProps {
  state: State;
  canEdit: boolean;
  presence?: Presence;
  say?(message: string): void;
  visibility?: Visibility;
  people?: readonly string[];
  texInNote?: ReturnType<typeof useNoteComments>;
  sheetRow?: string;
  commenter?: string | null;
  commentModerator?: boolean;
  onOpenNote?(path: string): void;
  onOpenLink?(path: string, mode: "foreground" | "background"): void;
  onSubmitForm?(submission: Submission): Promise<Outcome>;
  onReadFormResponses?(path: string): Promise<Outcome & { text?: string }>;
  onVoteForm?(vote: ResponseId & { vote: "up" | "none" }): Promise<Outcome>;
  onUpdateFormResponse?(change: ResponseId & Submission): Promise<Outcome>;
  onRetractFormResponse?(response: ResponseId): Promise<Outcome>;
  onLoadImage?(target: string): Promise<string | null>;
  onStoreImage?(image: { bytes: ArrayBuffer; contentType: string }): Promise<{ target: string } | { error: string }>;
  onImageProblem?(message: string): void;
  notePaths?: readonly string[];
  onChange(text: string): void;
  onSave(): void;
  onDiscard(): void;
  onUseTheirs(): void;
  onKeepMine(): void;
}
export function LinkTakerProvider(props: { value(url: string): boolean; children: ReactNode }): ReactNode;

/** The sample mailbox opens a page in memory and edits its text. */
export const emptyEditor: State;
export function editorReducer(state: State, action:
  | { type: "opened"; note: { path: string; text: string; etag: string; visibility: Visibility; inherited: Visibility; exception: boolean; readOnly: boolean } }
  | { type: "edited"; text: string }
): State;
