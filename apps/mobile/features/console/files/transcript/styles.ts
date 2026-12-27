/**
 * The folded transcript's stylesheet (`extension.ts`), given its colours the
 * way `mail/styles.ts` is, for the web page and the iOS web view alike.
 * (No backticks in the CSS comments: this is a template literal.)
 */

import type { CommentPalette } from "../comments/styles";
import { radii } from "../../../design/tokens/radii";
import { pointerType as typeScale } from "../../../design/tokens/typeScale";

export function transcriptStyles(colors: CommentPalette, font: string | undefined): string {
  return `
.cm-lp-root .cm-transcript {
  display: flex; align-items: center; gap: 10px; box-sizing: border-box;
  width: 100%; min-height: 52px; margin: 20px 0 0; padding: 0;
  background: transparent; border: 0; border-top: 1px solid ${colors.line};
  font-family: ${font}; font-size: ${typeScale.body}px; line-height: 22px; text-align: left;
  color: ${colors.text}; cursor: pointer;
}
.cm-lp-root .cm-transcript:hover .cm-transcript-length { color: ${colors.text}; }
.cm-lp-root .cm-transcript:focus-visible { outline: 2px solid ${colors.accent}; outline-offset: 2px; border-radius: ${radii.sm}px; }
.cm-lp-root .cm-transcript-chev {
  flex: none; box-sizing: border-box; width: 7px; height: 7px; margin: 0 5px 0 3px;
  border-right: 1.6px solid currentColor; border-bottom: 1.6px solid currentColor;
  transform: rotate(-45deg);
}
.cm-lp-root .cm-transcript-open .cm-transcript-chev { transform: translateY(-2px) rotate(45deg); }
.cm-lp-root .cm-transcript-name { flex: 1; min-width: 0; font-weight: 600; }
.cm-lp-root .cm-transcript-length { font-size: ${typeScale.ui}px; font-variant-numeric: tabular-nums; color: ${colors.muted}; }
.cm-lp-root .cm-transcript-turn { display: block; font-family: ${font}; font-size: ${typeScale.ui}px; line-height: 20px; color: ${colors.muted}; }
.cm-lp-root .cm-transcript-who { margin-right: 8px; font-weight: 600; color: ${colors.text}; }
.cm-lp-root .cm-transcript-when { font-variant-numeric: tabular-nums; }
`;
}
