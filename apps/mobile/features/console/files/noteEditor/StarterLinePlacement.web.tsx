import { createPortal } from "react-dom";
import { StarterLine, type StarterLineProps } from "./StarterLine";

/** The starter line on the web, in the editor's box under the title, over the note's other details (`chips/ChipsPlacement.web.tsx`). */
export function StarterLinePlacement({ host, gutter: _gutter, ...line }: StarterLineProps & { host: HTMLElement | null; gutter: number }) {
  return host === null ? null : createPortal(<StarterLine {...line} />, host);
}
