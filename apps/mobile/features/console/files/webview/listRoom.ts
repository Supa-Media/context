/**
 * Room for the list behind `/` and `[[` where the note is the page.
 *
 * On a phone the web view is exactly as tall as its document and the page round
 * it scrolls, so the guest cannot see the keyboard, and a list under the last
 * line of a short note was cut off at the web view's foot. While the list is
 * open the document is as tall as the list needs, and the caret reported to the
 * host reaches down over it, so the page scrolls until both are above the keys.
 */

import { completionStatus } from "@codemirror/autocomplete";
import { Prec, type Extension } from "@codemirror/state";
import { EditorView, tooltips } from "@codemirror/view";
import { MARGIN } from "../../../design/components/popoverPlacement";
import { layout } from "../../../design/tokens/layout";
import { seen } from "../completionList";

/** The most of the list the page scrolls for: on a small phone the line being typed has to stay in sight too. */
const SHOWN = 200;

const isPage = (view: EditorView): boolean => view.dom.ownerDocument.documentElement.clientWidth < layout.narrowBreakpoint;

/** How tall the open list is with the air round it, or 0. */
function listHeight(view: EditorView): number {
  if (!isPage(view) || completionStatus(view.state) !== "active") return 0;
  const list = view.dom.querySelector<HTMLElement>(".cm-tooltip-autocomplete");
  return list === null ? 0 : list.offsetHeight + 2 * MARGIN;
}

/** How far down the document the list reaches from a caret whose foot is at `caret`. */
export const listFoot = (view: EditorView, caret: number | undefined): number => (caret === undefined ? 0 : caret + listHeight(view));

/** The foot of the caret for the host to keep in sight, the list under it counted. */
export const caretFoot = (view: EditorView, caret: number): number => caret + Math.min(SHOWN, listHeight(view));

export function listRoom(changed: () => void): Extension {
  return [
    Prec.highest(
      tooltips({
        // Always under the line: the page makes the room, and above it may be off the screen.
        tooltipSpace: (view) => (isPage(view) ? { top: 0, left: MARGIN, right: view.dom.ownerDocument.documentElement.clientWidth - MARGIN, bottom: 1e6 } : seen(view)),
      }),
    ),
    EditorView.updateListener.of((update) => {
      if (completionStatus(update.startState) !== completionStatus(update.state)) changed();
    }),
  ];
}
