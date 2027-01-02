/** The workspace behind a Mail page and the addresses it can open. */
import type { HookRow } from "./bots";
import type { FolderListSource, NoteEditorProps } from "./notes";
import type { CleanPathIndex } from "./start";

export interface MailWorkspace {
  id: string;
  slug: string;
  role: string;
  kind: string;
  hosting?: "local";
  pinned?: boolean;
}

interface PageFiles {
  canEdit: boolean;
  linkPaths: readonly string[];
  select(path: string): void;
  openBeside?(path: string): boolean;
  closeBeside?(path: string): void;
  unreadable?: string | null;
  notFound?: string | null;
  // Only the host resolver opens this review.
  conflict: object | null;
  resolveWith(text: string): void;
  editor: NoteEditorProps["state"];
  say?: NoteEditorProps["say"];
  submitForm?: NoteEditorProps["onSubmitForm"];
  readFormResponses?: NoteEditorProps["onReadFormResponses"];
  voteForm?: NoteEditorProps["onVoteForm"];
  updateFormResponse?: NoteEditorProps["onUpdateFormResponse"];
  retractFormResponse?: NoteEditorProps["onRetractFormResponse"];
  loadImage?: NoteEditorProps["onLoadImage"];
  storeImage?: NoteEditorProps["onStoreImage"];
  setDraft: NoteEditorProps["onChange"];
  save: NoteEditorProps["onSave"];
  discard: NoteEditorProps["onDiscard"];
  useTheirs: NoteEditorProps["onUseTheirs"];
  keepMine: NoteEditorProps["onKeepMine"];
}

export interface MailData {
  selectedContextId: string | null;
  contexts: readonly MailWorkspace[];
  viewer: { name?: string };
  visitor?: object;
  members: { members: readonly { handle?: string; name?: string }[] };
  endpoint: string;
  folderLists?: FolderListSource;
  files: PageFiles;
}
export function useOptionalConsoleData(): MailData | null;
export function capabilitiesForRole(role: string | undefined): { isOwner: boolean };
export function cloudIdOf(workspace: MailWorkspace | undefined): string | null;
export function useAreasOn(): boolean | "pending";
/** Whether Bots is on here. Off, every bot is paused and none has a page. */
export function useBotsOn(): boolean;
export function useBotHooks(workspaceId: string | null): readonly HookRow[] | undefined;
export function refusalOf(error: unknown): unknown;
export function useOpenAddress(): (address: string) => void;
export function settingsHref(slug: string, section: "sharing"): string;
export function consoleOrigin(): string;
export function noteLinkPath(slug: string, path: string): string;
export function noteFromQuery(value: string | undefined): string | null;
export function archiveFolderNow(): string;
export function baseName(path: string): string;
export function displayName(name: string): string;
export function cleanPathIndexOf(listings: Record<string, never>, paths: readonly string[]): CleanPathIndex;
export function resolveCleanNotePath(index: CleanPathIndex, path: string): string | null;

export function grantRetryAfterMs(error: unknown): number | null;
export function now(): number;
export function sendClock(): {
  kept(id: string, pressed: number, online: boolean): void;
  drew(going: readonly { id: string; problem: string | null; landed?: unknown }[]): void;
};
