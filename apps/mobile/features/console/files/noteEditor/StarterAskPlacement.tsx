import { StarterAsk } from "./StarterAsk";

/**
 * The Ask Tex button on native, drawn after the editor (SUPA-205). A phone's
 * editor is a `WebView` sized to its content (the guest's `height` message,
 * `webview/protocol.ts`), and the Ask Tex starter's body is one paragraph, so
 * the button sits right under the sentence, as the approved mock draws it.
 * The web draws the same button inside the editor (`.web.tsx`).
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
  return <StarterAsk text={text} path={path} gutter={gutter} compact={compact} />;
}
