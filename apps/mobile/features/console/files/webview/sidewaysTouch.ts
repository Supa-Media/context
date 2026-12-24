import { ViewPlugin, type EditorView } from "@codemirror/view";
import { leaveAlone, selecting } from "../../phoneShell/leaveAlone";

/**
 * Tells the app that the finger just put down is the note's own to drag: on a wide table, or at the end of a selection.
 * The app's swipe for files and tools runs outside this web view and cannot see either (`phoneShell/swipeHold.ts`).
 */
export function sidewaysTouch(hold: () => void) {
  return ViewPlugin.define((view: EditorView) => {
    const page = view.dom.ownerDocument;
    const down = (event: TouchEvent) => {
      if (selecting() || leaveAlone(event.target, page.documentElement)) hold();
    };
    // A long press that selects a word goes on as a drag of the selection's end, in the same touch.
    const selected = () => {
      if (selecting()) hold();
    };
    page.addEventListener("touchstart", down, { capture: true, passive: true });
    page.addEventListener("selectionchange", selected);
    return {
      destroy() {
        page.removeEventListener("touchstart", down, { capture: true });
        page.removeEventListener("selectionchange", selected);
      },
    };
  });
}
