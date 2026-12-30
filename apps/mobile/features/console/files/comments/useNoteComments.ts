import type { ConsoleContext, ConsoleData } from "../../types";
import { texChatTarget } from "../../layout/slots";
import type { FolderListSource } from "../listBlock/model";
import { noteRefOf, useMentionables, useTexInNote } from "./tex/useTexInNote";

/** Console and Mail share the same comment recipients, note access checks and Tex host. */
export function useNoteComments(data: ConsoleData | null, current: ConsoleContext | null | undefined, source: FolderListSource | undefined) {
  const editor = data?.files?.editor;
  const mentions = useMentionables(data?.members?.members, source, {
    workspaceId: data?.visitor !== undefined ? null : data?.selectedContextId,
    slug: current?.slug,
    path: editor?.path ?? null,
  });
  return useTexInNote({
    tex: data ? texChatTarget(data) : null,
    note: editor ? noteRefOf(current?.id, editor) : null,
    mentions,
  });
}
