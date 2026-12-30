import type { SyntaxNode } from "@lezer/common";
import { syntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { wikiLinkExtent, type TextRange } from "../livePreview/reveal";
import { symbolsHidden } from "../livePreview/symbols";
import { spotAt } from "./caretPlace";
import { itemLine } from "./listLines";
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

/** A drag uses the same output filter as copy in CodeMirror, but moves the
 * original range. Only expand explicit clipboard events. Menu cuts already
 * have their exact range from before the asynchronous clipboard write. */
function copyOrCut(event: ClipboardEvent, view: EditorView): boolean {
  const { state, contentDOM } = view;
  const data = event.clipboardData;
  if (!data || !symbolsHidden(state)) return false;
  const selection = contentDOM.ownerDocument.getSelection();
  if (!selection || !contentDOM.contains(selection.anchorNode) || !contentDOM.contains(selection.focusNode)) return false;
  const selected = state.selection.ranges.filter((range) => !range.empty);
  const ranges = selected.map((range) => clipboardRange(state, range));
  if (!ranges.some(({ from, to }, i) => from !== selected[i]!.from || to !== selected[i]!.to)) return false;

  const text = ranges.map(({ from, to }) => state.sliceDoc(from, to)).join(state.lineBreak);
  event.preventDefault();
  data.setData("text/plain", text);
  if (event.type === "cut" && !state.readOnly) {
    view.dispatch({ changes: ranges, userEvent: "delete.cut", scrollIntoView: true });
  }
  return true;
}

/** Replace matching wrappers together with their words. Pasting ordinary
 * text still inherits the destination style through keepStyles. */
const pasteOverFormatting = EditorState.transactionFilter.of((tr) => {
  const state = tr.startState;
  const { main, ranges } = state.selection;
  if (!tr.isUserEvent("input.paste") || ranges.length !== 1 || main.empty || !symbolsHidden(state)) return tr;
  let { from, to } = clipboardRange(state, main);
  if (from === main.from && to === main.to) return tr;
  let insert = "";
  tr.changes.iterChanges((a, b, _start, _end, text) => {
    if (a === main.from && b === main.to) insert = text.toString();
  });
  if (!insert) return tr;
  const line = state.doc.lineAt(from);
  const incoming = itemLine(insert);
  const prefix = from === line.from && to >= line.to ? wordsStart(state, line) : 0;
  const block = prefix > 0
    && (incoming !== null || /^ {0,3}(?:#{1,6}[ \t]|>)/.test(insert));
  if (block) {
    // Moving text between numbered items keeps the destination's ordinal.
    const target = itemLine(line.text);
    if (target && incoming && target.marker.length > 1 && incoming.marker.length > 1) {
      insert = line.text.slice(0, target.markerFrom + target.marker.length)
        + insert.slice(incoming.markerFrom + incoming.marker.length);
    }
  } else {
    // A pasted inline span can replace a matching span within a heading
    // or list item without changing the line itself.
    from = Math.min(main.from, from + prefix);
    if (from === main.from && to === main.to) return tr;
    if (!insert.startsWith(state.sliceDoc(from, main.from)) || !insert.endsWith(state.sliceDoc(main.to, to))) return tr;
  }
  return {
    changes: { from, to, insert },
    selection: { anchor: from + insert.length },
    userEvent: "input.paste",
    scrollIntoView: true,
  };
});

export const formattedClipboard = [
  EditorView.domEventHandlers({ copy: copyOrCut, cut: copyOrCut }),
  pasteOverFormatting,
];
