/**
 * The note itself: markdown, drawn as the document it is.
 *
 * The implementation lives in `noteEditor/`, one module per piece of the
 * surface; `noteEditor/NoteEditor.tsx` carries the argument for how it is
 * drawn. This path stays the one every caller and test imports.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the editor and everything only it draws
 * (CodeMirror and its languages, the live preview, sheets, comments, embeds)
 * is its own chunk, shared with the web Live Preview editor
 * (`editorViews.web.ts`), fetched the first time a note opens, so a first load that
 * never opens a note doesn't carry it. With the flag off it is a plain
 * `require` and the build is what it was. The flag is written inline so Metro
 * folds it (see `../../app/lazyView.tsx`). Projects/app-code-split, S3.
 */

import type { ComponentType } from "react";
import { lazyView } from "../../app/lazyView";
import type { NoteEditorProps } from "./noteEditor/props";

export const NoteEditor: ComponentType<NoteEditorProps> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./editorViews").then((m) => m.NoteEditor))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./noteEditor/NoteEditor").NoteEditor;

export type { NoteEditorProps } from "./noteEditor/props";
