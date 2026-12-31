import type { EditorView } from "@codemirror/view";
import { focusCell } from "../livePreview/gridDom";
import { cellAt } from "./cellSelection";
import { focusFromKeyboard } from "../../../design/focusModality";

/**
 * A comment's card or sheet is about to go, and the keyboard was in it: it goes back to the note, not to the top of the
 * page, and to the table's cell when `at` is in one. Not after a finger, where the note taking the cursor would raise the phone's keyboard.
 */
export function returnFocus(view: EditorView, leaving: HTMLElement | null, at: number): void {
  if (leaving === null || !leaving.contains(leaving.ownerDocument.activeElement) || !focusFromKeyboard()) return;
  // Out of the update that closed it: the editor can't be told anything in the middle of one.
  queueMicrotask(() => {
    const held = view.dom.ownerDocument.activeElement;
    if (!view.dom.isConnected || (held !== null && held !== view.dom.ownerDocument.body)) return;
    const cell = cellAt(view, Math.min(at, view.state.doc.length));
    if (cell === null || !focusCell(cell.wrap, cell.row, cell.column, "end")) view.focus();
  });
}
