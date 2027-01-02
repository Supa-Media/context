/** The comment inbox, the open thread and the editor beside it. */
import type { FolderListSource } from "@context/sdk/folder";
import type { CommentThread } from "@context/shared/src/comments.cjs";
import type { NoteEditorProps } from "./notes";
import type { useOptionalConsoleData } from "./places";

type Follow = "mute" | "unsubscribe";
export type CommentsAsk = (call: {
  readonly filter: "all";
  readonly follow?: { readonly path: string; readonly mode: Follow; readonly thread?: string };
}) => Promise<unknown>;
export function useCommentsAsk(workspaceId: string | null, slug: string | undefined): CommentsAsk | null;
export function follow(ask: CommentsAsk, path: string, mode: Follow, thread?: string): Promise<{ ok: boolean; answer: unknown }>;

export function commentFromQuery(value: string | undefined): string | null;
export function wantThreadIn(path: string, thread: string): void;
export function askLine(thread: CommentThread, viewer: string | null, nameOf: (author: string) => string): string | null;
export function mayResolve(thread: CommentThread, viewer: string | null, moderator: false): boolean;
export function delegateLabel(author: string): { name: string; forWhom: string | null };
export interface MentionRow {
  readonly pick: string;
  readonly name: string;
  readonly handle: string | null;
  readonly bot: boolean;
  readonly disabled: boolean;
  readonly hint: { readonly kind: "delegate" | "locked"; readonly text: string } | null;
}

type Data = NonNullable<ReturnType<typeof useOptionalConsoleData>>;
interface NoteComments {
  useNoteComments(data: Data | null, workspace: Data["contexts"][number] | null | undefined, source: FolderListSource | undefined): NoteEditorProps["texInNote"];
}
export const useNoteComments: NoteComments["useNoteComments"];
export function commenterFor(name: string | null | undefined, visitor: boolean): string | null;
/** Start a comment on the selection at the time of the press. */
export function commentIn(host: unknown): (() => boolean) | undefined;
