import { StarterAsk } from "./StarterAsk";

/**
 * The Ask Tex button on native, drawn after the editor (SUPA-205). A phone's
 * editor is a `WebView` sized to its content (the guest's `height` message,
 * `webview/protocol.ts`), and the Ask Tex starter's body is one paragraph, so
 * the button sits right under the sentence, as the approved mock draws it.
 * The web draws the same button inside the editor (`.web.tsx`).
 *
 * Only at compact. Wider, the editor fills its region and scrolls itself, so a
 * button after it would sit at the bottom of the screen (A-P25); there the
 * editor keeps room under the paragraph and draws the button over it
 * (`LiveEditor`'s `starterAsk`).
 */
export function StarterAskPlacement({
  text,
  path,
  gutter,
  compact,
}: {
  host: HTMLElement | null;
  text: string;
  path: string | null;
  gutter: number;
  compact: boolean;
}) {
  if (!compact) return null;
  return <StarterAsk text={text} path={path} gutter={gutter} compact={compact} />;
}
