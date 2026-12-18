/**
 * A ```csv fence in a note: which fences are drawn as a table.
 *
 * The rows are in the note itself, so unlike `![[data/x.csv]]` (`./model.ts`)
 * nothing is read from a host and every surface that draws the editor draws
 * the table. Everything the editor decides about it is here and pure, so
 * `__tests__/csvFence.test.ts` holds it without a browser: that only a closed
 * fence tagged `csv` counts, that one in the frontmatter or inside another
 * fence does not, that an empty body stays code, and that the caret on the
 * fence gives the Markdown back (the reveal rule a `list` fence follows).
 */

import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

import { fenceTag } from "../listBlock/model";
import { revealSelection } from "../livePreview/engagement";
import { selectionTouches } from "../livePreview/reveal";

/** The info-string word that makes a fence a table. */
export const CSV_FENCE_LANG = "csv";

/** One drawn fence: the whole fence (open line to close line) and its CSV text. */
export interface CsvFence {
  from: number;
  to: number;
  /** The CSV between the fences, without the closing newline: what "Copy CSV" copies. */
  body: string;
}

/**
 * With `touched`, the other half: the closed fences the selection is in, which show their Markdown, so the editor
 * can put "Show table" under them (Dev's approved mock, 2026-12-11).
 *
 * Every ```csv fence to draw right now: closed, at the margin, outside the
 * frontmatter, with something in it, and not touched by the selection.
 * An unclosed fence is somebody still typing it, and stays text.
 */
export function csvFences(state: EditorState, frontEnd = 0, touched = false): CsvFence[] {
  const fences: CsvFence[] = [];
  const selection = revealSelection(state);
  syntaxTree(state).iterate({
    from: 0,
    to: state.doc.length,
    enter(node) {
      if (node.from < frontEnd) return;
      if (node.name !== "FencedCode") return;
      const fence = node.node;
      if (fenceTag(state.doc, fence) !== CSV_FENCE_LANG) return false;
      const open = state.doc.lineAt(fence.from);
      const close = state.doc.lineAt(fence.to);
      if (open.from !== fence.from || close.to !== fence.to) return false;
      if (fence.getChildren("CodeMark").length < 2 || close.number === open.number) return false;
      if (selectionTouches({ from: fence.from, to: fence.to }, selection) !== touched) return false;
      const bodyFrom = Math.min(open.to + 1, close.from);
      const body = bodyFrom >= close.from ? "" : state.doc.sliceString(bodyFrom, close.from - 1);
      if (body.trim() === "") return false;
      fences.push({ from: fence.from, to: fence.to, body });
      return false;
    },
  });
  return fences;
}
