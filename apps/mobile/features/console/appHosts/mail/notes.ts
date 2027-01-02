import type { NeedsMore, Nothing } from "../needsMore";
import { api } from "@context/convex/_generated/api";
import { useAction } from "convex/react";
import { useReadNoteImage } from "../../files/useReadNoteImage";
import { useReadNote as useReader, type ReadNote } from "../../files/useReadNote";
import { useWriteNote as useWriter, type WriteNote } from "../../files/useWriteNote";

export { editorReducer, emptyEditor } from "../../files/editor";
export { NOT_SERVED_RETRY_MS, backoffMs } from "../../files/fileBrowser/objectTree";
export type { PropertyChanges } from "../../files/folderPage/useFolderPage";
export { dataUrlFor } from "../../files/imageBytes";
export { LinkTakerProvider } from "../../files/linkTaker";
export type { FolderListSource, ListNote } from "../../files/listBlock/model";
export type { NoteEditorProps } from "../../files/noteEditor/props";
export { isListToken } from "../../files/types";
export type { Visibility } from "../../files/types";

// Workspace ids arrive from the console as strings. Keep the hooks' stable callbacks intact.
type InWorkspace<T> = Omit<T, "workspaceId"> & { workspaceId: string };
export const useReadNote = useReader as () => (args: InWorkspace<Parameters<ReadNote>[0]>) => ReturnType<ReadNote>;
export const useWriteNote = useWriter as () => (args: InWorkspace<Parameters<WriteNote>[0]>) => ReturnType<WriteNote>;

export function useReadPicture() {
  const read = useReadNoteImage(useAction(api.functions.files.readNoteImage));
  return read as (workspaceId: string, notePath: string, leaf: string) => Promise<string | null>;
}

type Fits<Host extends Contract, Contract> = Host;
export type HostNotes = Fits<typeof import("./notes"), typeof import("@context/mail/host/notes")>;
export type HostNotesAsks = Nothing<NeedsMore<typeof import("./notes"), typeof import("@context/mail/host/notes")>>;
