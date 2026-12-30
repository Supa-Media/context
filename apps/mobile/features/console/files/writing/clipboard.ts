import type { SyntaxNode } from "@lezer/common";
import { syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { wikiLinkExtent, type TextRange } from "../livePreview/reveal";
import { symbolsHidden } from "../livePreview/symbols";
import { spotAt } from "./caretPlace";
import { wordsStart } from "./lineOpening";

/** Include a wrapper only if all its visible content was selected. A mark
 * touching the selection could equally belong to an adjacent, unselected word. */
export function clipboardRange(state: EditorState, range: TextRange): TextRange {
  let { from, to } = range;
  if (from === to || !symbolsHidden(state)) return range;
  const tree = syntaxTree(state);
  const start = spotAt(state, from).from;
  const end = spotAt(state, to).to;

  // Only ancestors at the two edges can be missing delimiters. Work inside out.
  for (const side of [1, -1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(side === 1 ? range.from : range.to, side); node; node = node.parent) {
      if (!inlineFormatting.has(node.name) && !node.name.startsWith("ATXHeading")) continue;
      const span = wikiLinkExtent(node, state.doc);
      if (span.from >= start && span.to <= end) {
        from = Math.min(from, span.from);
        to = Math.max(to, span.to);
      }
    }
  }

  // List markers are widgets or styled numbers, so they aren't hidden marks.
  // Only take a line prefix for a whole line, never for its first word alone.
  const line = state.doc.lineAt(from);
  if (to >= line.to && from > line.from && from === line.from + wordsStart(state, line)) {
    from = line.from;
  }
  return { from, to };
}

const inlineFormatting = new Set([
  "StrongEmphasis", "Emphasis", "Strikethrough", "Highlight", "Underline", "InlineCode", "Link", "Escape",
]);

/** Keep CodeMirror's own clipboard transport, line-wise copy and paste handling. */
export const formattedClipboard = [
  EditorView.clipboardOutputFilter.of((text, state) => {
    const ranges = state.selection.ranges.filter((range) => !range.empty);
    if (!ranges.length || !symbolsHidden(state)) return text;
    return ranges.map((range) => {
      const { from, to } = clipboardRange(state, range);
      return state.sliceDoc(from, to);
    }).join(state.lineBreak);
  }),
  EditorState.transactionFilter.of((tr) => {
    if (!tr.isUserEvent("delete.cut") || !symbolsHidden(tr.startState)) return tr;
    const state = tr.startState;
    const ranges = state.selection.ranges.filter((range) => !range.empty);
    if (!ranges.length) return tr;
    // The menu can finish asynchronously, after the selection has changed.
    // Only retarget CodeMirror's exact selection deletion.
    let index = 0;
    let matches = true;
    tr.changes.iterChanges((from, to, _a, _b, insert) => {
      const range = ranges[index++];
      if (range?.from !== from || range.to !== to || insert.length) matches = false;
    }, true);
    if (!matches || index !== ranges.length) return tr;
    return {
      changes: ranges.map((range) => clipboardRange(state, range)),
      userEvent: "delete.cut",
      scrollIntoView: tr.scrollIntoView,
    };
  }),
];
