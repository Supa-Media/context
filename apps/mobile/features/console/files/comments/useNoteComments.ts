import { cloudIdOf } from "../../cloudId";
import { selectedContext, type ConsoleContext, type ConsoleData } from "../../types";
import { texChatTarget } from "../../layout/slots";
import type { FolderListSource } from "../listBlock/model";
import { noteRefOf, useMentionables, useTexInNote } from "./tex/useTexInNote";

/** Console and Mail share the same comment recipients, note access checks and Tex host. */
export function useNoteComments(data: ConsoleData | null, current: ConsoleContext | null | undefined, source: FolderListSource | undefined) {
  const editor = data?.files?.editor;
  const people = useMentionables(data?.members?.members, source, {
    workspaceId: data == null || data.visitor !== undefined ? null : cloudIdOf(selectedContext(data)),
    slug: current?.slug,
    path: editor?.path ?? null,
  });
  return useTexInNote({
    tex: data ? texChatTarget(data) : null,
    note: editor ? noteRefOf(cloudIdOf(current), editor) : null,
    people,
  });
}
