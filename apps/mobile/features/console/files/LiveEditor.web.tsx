/**
 * The Live Preview editor, on web.
 *
 * The implementation lives in `liveEditorWeb/`, one module per
 * responsibility: the component and its effects, the build of the view, the
 * collaborative binding, the right-click menu, the stylesheet and the props
 * contract. This path stays the entry point, because its `.web.tsx` suffix is
 * what makes the web bundler pick it over `LiveEditor.tsx`, and because the
 * native half and every caller import the contract types from here.
 *
 * With `EXPO_PUBLIC_CODE_SPLIT` on, the editor (CodeMirror, the live preview
 * decorations and the collaborative binding) is its own chunk, shared with
 * the note editor (`editorViews.web.ts`), fetched the first time a note opens. With the flag off it is a plain `require` and the
 * build is what it was. The flag is written inline so Metro folds it (see
 * `../../app/lazyView.tsx`). Projects/app-code-split, S3.
 */

import type { ComponentType } from "react";
import { lazyView } from "../../app/lazyView";
import type { LiveEditorProps } from "./liveEditorWeb/contract";

export const LiveEditor: ComponentType<LiveEditorProps> =
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? lazyView(() => import("./editorViews.web").then((m) => m.LiveEditor))
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      require("./liveEditorWeb/LiveEditor.web").LiveEditor;

export type { EditorControls, LiveEditorProps } from "./liveEditorWeb/contract";
