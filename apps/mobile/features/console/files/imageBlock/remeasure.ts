import type { EditorView } from "@codemirror/view";

/**
 * Tell CodeMirror that a drawn row has a new height: its bytes arrived, or a
 * drag is resizing it.
 *
 * CodeMirror turns a press into a place in the text from heights it measured
 * earlier, and measures again on its own only when the whole content's height
 * has changed. Content is at least as tall as the window, so in a note shorter
 * than that it never does: a press on the line under a picture put the caret at
 * the end of the note. `requestMeasure` alone asks the same question and gets
 * the same answer. The flag is CodeMirror's own and has no public setter;
 * `imageControls.test.ts` fails if it goes.
 */
export function remeasure(view: EditorView): void {
  const state = (view as unknown as { viewState: { mustMeasureContent: boolean | "refresh" } }).viewState;
  state.mustMeasureContent ||= true;
  view.requestMeasure();
}

/** Remeasure whenever `row` changes size, for as long as it is in the note. jsdom has no observer. */
export function remeasureOnResize(view: EditorView, row: HTMLElement): void {
  if (typeof ResizeObserver === "undefined") return;
  new ResizeObserver(() => {
    if (row.isConnected) remeasure(view);
  }).observe(row);
}
