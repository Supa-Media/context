/**
 * A code block's box, line by line, and a rule drawn as a rule.
 *
 * The block is one quiet fill behind the code: its two fence lines are the
 * padding above and below, drawn short, with the language in the corner while
 * nobody is editing it. They keep that height with the caret in the block too,
 * where they show their own characters, so clicking into code never moves the
 * page (UI guide 12, "Code").
 *
 * Part of the Live Preview extension; `../livePreview.ts` is the facade that
 * re-exports the public names and holds the module map.
 */

import type { EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";

export interface FenceLine {
  /** The start of the line. */
  readonly from: number;
  readonly className: string;
}

/** Every line of every fenced block, with the class that draws its part of the box. */
export function fenceLines(state: EditorState, frontEnd = 0): FenceLine[] {
  const out: FenceLine[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== "FencedCode") return;
      if (node.from < frontEnd) return false;
      const first = state.doc.lineAt(node.from).number;
      const last = state.doc.lineAt(node.to).number;
      const closed = node.node.getChildren("CodeMark").length > 1 && last > first;
      for (let number = first; number <= last; number += 1) {
        const parts = ["cm-lp-fence-line"];
        if (number === first) parts.push("cm-lp-fence-head");
        // An unclosed block's last line is code, and the box simply ends under it.
        if (number === last) parts.push(closed ? "cm-lp-fence-tail" : "cm-lp-fence-open");
        out.push({ from: state.doc.line(number).from, className: parts.join(" ") });
      }
      return false;
    },
  });
  return out;
}

/** Every `---` line that is a rule. */
export function ruleLines(state: EditorState, frontEnd = 0): { readonly from: number; readonly to: number }[] {
  const out: { from: number; to: number }[] = [];
  syntaxTree(state).iterate({
    enter(node) {
      if (node.name !== "HorizontalRule" || node.from < frontEnd) return;
      out.push({ from: node.from, to: node.to });
    },
  });
  return out;
}
