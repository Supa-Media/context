/**
 * Which line of a note is its title. Its own module so the decoration pass and
 * the web editor's title (`../liveEditorWeb/titleLine.ts`) ask one function.
 */

import type { EditorState } from "@codemirror/state";

/** Where the title is: the whole line, and where its words start after `# `. */
export function titleRange(state: EditorState): { from: number; to: number; textFrom: number } | null {
  const doc = state.doc;
  let number = 1;
  // Frontmatter first, as `titleFor` skips it — the two must agree on which
  // line is the title, or the caret is "in the title" on a line the rename
  // does not read.
  if (doc.lines >= 1 && doc.line(1).text.trim() === "---") {
    number = 2;
    while (number <= doc.lines && doc.line(number).text.trim() !== "---") number += 1;
    number += 1;
  }
  while (number <= doc.lines && doc.line(number).text.trim() === "") number += 1;
  if (number > doc.lines) return null;
  const line = doc.line(number);
  const heading = /^(\s*#\s+)/.exec(line.text);
  if (heading === null) return null;
  return { from: line.from, to: line.to, textFrom: line.from + heading[1]!.length };
}
