/**
 * The note editor, as `NoteEditor.tsx` lazy-loads it off the web. The web has
 * its own `editorViews.web.ts`, which adds the Live Preview editor to the same
 * chunk. Projects/app-code-split, S3.
 */
export { NoteEditor } from "./noteEditor/NoteEditor";
