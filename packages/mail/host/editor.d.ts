/** The note editor and the two ways to settle conflicting edits in a page opened from Mail. */
import type { ComponentType } from "react";
import type { NoteEditorProps } from "./notes";
import type { useOptionalConsoleData } from "./places";

type Files = NonNullable<NonNullable<ReturnType<typeof useOptionalConsoleData>>["files"]>;
export const NoteEditor: ComponentType<NoteEditorProps>;
export const ConflictResolver: ComponentType<{
  review: NonNullable<Files["conflict"]>;
  onKeepTheirs: Files["useTheirs"];
  onResolveWith: Files["resolveWith"];
}>;
