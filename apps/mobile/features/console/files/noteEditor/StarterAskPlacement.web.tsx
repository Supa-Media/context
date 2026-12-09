import { createPortal } from "react-dom";
import { StarterAsk } from "./StarterAsk";

/**
 * The Ask Tex button on the web: portalled into `host`, which the editor keeps
 * in a box under the note's first paragraph (`liveEditorWeb/starterAskSlot.ts`),
 * so the sentence is read first and the button follows it (SUPA-205). The box
 * is inside the editor's own column, so the button takes no gutter of its own.
 */
export function StarterAskPlacement({
  host,
  text,
  path,
  compact,
}: {
  host: HTMLElement | null;
  text: string;
  path: string | null;
  gutter: number;
  compact: boolean;
}) {
  if (host === null) return null;
  return createPortal(<StarterAsk text={text} path={path} gutter={0} compact={compact} />, host);
}
