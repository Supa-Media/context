/**
 * The note editor and the web Live Preview editor, as one chunk.
 *
 * `NoteEditor` and `LiveEditor.web` lazy-load from this one module, so with
 * `EXPO_PUBLIC_CODE_SPLIT` on they share a single chunk. The note editor draws
 * the live editor, and both reach CodeMirror, the live preview, sheets and
 * comments; as two chunks that shared code would move to `__common`, which
 * every first load fetches (`@expo/metro-config` serializeChunks). The folder
 * page's side panel reaches the live editor through the same module, so it
 * loads this chunk too. Projects/app-code-split, S3.
 */
export { NoteEditor } from "./noteEditor/NoteEditor";
export { LiveEditor } from "./liveEditorWeb/LiveEditor.web";
