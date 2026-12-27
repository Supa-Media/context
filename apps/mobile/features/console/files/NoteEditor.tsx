/**
 * The note itself: markdown, drawn as the document it is.
 *
 * The implementation lives in `noteEditor/`, one module per piece of the
 * surface; `noteEditor/NoteEditor.tsx` carries the argument for how it is
 * drawn. This path stays the one every caller and test imports.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the editor and everything only it draws
 * (CodeMirror and its languages, the live preview, sheets, comments, embeds)
 * loads with the other folder and note views as one chunk
 * (`workspaceViews.ts`), fetched the first time one opens, so a first load
 * that never opens one doesn't carry it. With the flag off it is a plain
 * `require` and the build is what it was. The flag is written inline so Metro
 * folds it (see `../../app/lazyView.tsx`). Projects/app-code-split, S3.
 */

import type { ComponentType } from "react";
import { lazyView } from "../../app/lazyView";
import type { NoteEditorProps } from "./noteEditor/props";
import { workspaceViewsNow } from "./workspaceViewsNow";

export const NoteEditor: ComponentType<NoteEditorProps> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./workspaceViews").then((m) => m.NoteEditor), undefined, () => workspaceViewsNow()?.NoteEditor ?? null)
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./noteEditor/NoteEditor").NoteEditor;

export type { NoteEditorProps } from "./noteEditor/props";
