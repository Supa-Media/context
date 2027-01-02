import { api } from "@context/convex/_generated/api";
import { useAction } from "convex/react";
import { useReadNoteImage } from "../../files/useReadNoteImage";

export { editorReducer, emptyEditor } from "../../files/editor";
export { NOT_SERVED_RETRY_MS, backoffMs } from "../../files/fileBrowser/objectTree";
export type { PropertyChanges } from "../../files/folderPage/useFolderPage";
export { dataUrlFor } from "../../files/imageBytes";
export { LinkTakerProvider } from "../../files/linkTaker";
export type { FolderListSource, ListNote } from "../../files/listBlock/model";
export type { NoteEditorProps } from "../../files/noteEditor/props";
export { isListToken } from "../../files/types";
export type { Visibility } from "../../files/types";
export { useReadNote } from "../../files/useReadNote";
export { useWriteNote } from "../../files/useWriteNote";

export function useReadPicture() {
  return useReadNoteImage(useAction(api.functions.files.readNoteImage));
}
