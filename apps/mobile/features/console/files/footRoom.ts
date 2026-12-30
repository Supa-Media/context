import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/**
 * Something floats over the foot of this editor (a meeting's recorder): the
 * line being typed is kept above it, not only inside the window. How tall it
 * is comes from the page around the editor, which is what knows it is there.
 */
export function footRoom(): Extension {
  return EditorView.scrollMargins.of((view) => {
    const said = view.dom.closest<HTMLElement>("[data-foot-room]")?.dataset.footRoom;
    return said === undefined ? null : { bottom: Number(said) || 0 };
  });
}
