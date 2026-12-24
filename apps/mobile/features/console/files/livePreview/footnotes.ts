/**
 * A footnote's two halves: the mark in a sentence, `[^1]`, and the line that
 * answers it, `[^1]: Interviews are…`.
 *
 * The grammar has no footnote. It reads the mark as a link whose words are
 * `^1`, and drew exactly that, in link blue at the size of the sentence. What a
 * reader knows a footnote by is a small raised number, so the caret under it is
 * put away with the brackets, and comes back with them when the mark is being
 * edited (UI guide 12, "Footnotes").
 *
 * Part of the Live Preview extension; `../livePreview.ts` is the facade that
 * re-exports the public names and holds the module map.
 */

import type { Text } from "@codemirror/state";

export interface Footnote {
  /** The `^`, and for the answering line the `:` after the mark: hidden while nobody edits the mark. */
  readonly hidden: readonly { readonly from: number; readonly to: number }[];
  /** The start of the answering line, or `null` for a mark in a sentence. */
  readonly answers: number | null;
}

/** The footnote a `Link` node over `from..to` is, or `null` when it is a link. */
export function footnoteAt(doc: Text, from: number, to: number): Footnote | null {
  if (!/^\[\^[^\]\s]+\]$/.test(doc.sliceString(from, to))) return null;
  const caret = { from: from + 1, to: from + 2 };
  const line = doc.lineAt(from);
  const answers = line.from === from && doc.sliceString(to, to + 1) === ":";
  return answers ? { hidden: [caret, { from: to, to: to + 1 }], answers: line.from } : { hidden: [caret], answers: null };
}
