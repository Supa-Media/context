import { EditorView } from "@codemirror/view";
import { startComment } from "../../../files/comments/extension";

/** Starts a comment on the words selected in the editor inside `host`; false when none are. */
export function commentIn(host: unknown): (() => boolean) | undefined {
  if (!(host instanceof HTMLElement)) return undefined;
  return () => {
    const dom = host.querySelector<HTMLElement>(".cm-editor");
    const view = dom === null ? null : EditorView.findFromDOM(dom);
    return view !== null && startComment(view);
  };
}
