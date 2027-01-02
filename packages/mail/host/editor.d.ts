/** Mail returns the host's review, presence and comment state without opening them. */
import type { ReactNode } from "react";
import type { NoteEditorProps } from "./notes";
import type { MailData } from "./places";

type Files = MailData["files"];
interface Views {
  NoteEditor(props: NoteEditorProps): ReactNode;
  ConflictResolver(props: {
    review: NonNullable<Files["conflict"]>;
    onKeepTheirs: Files["useTheirs"];
    onResolveWith: Files["resolveWith"];
  }): ReactNode;
}
export const NoteEditor: Views["NoteEditor"];
export const ConflictResolver: Views["ConflictResolver"];
