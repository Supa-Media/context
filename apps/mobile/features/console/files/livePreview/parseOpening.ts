import { forceParsing } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";

/** About five screens of a note, which is more than any window shows at once. */
const OPENING = 12_000;
/** The longest a note's first drawing waits for its grammar. */
const BUDGET_MS = 150;

/**
 * Read the start of the note to the end of the grammar before it is first drawn.
 *
 * CodeMirror parses for 20ms as a note opens and leaves the rest to an idle moment. A busy page can spend that on
 * nothing: the note was then drawn as plain lines, `##` and `- ` showing, and became a formatted note up to a second
 * later, moving every line. Measured on a cold note link, one load in five (2026-12-22).
 */
export function parseOpening(view: EditorView): void {
  forceParsing(view, Math.min(view.state.doc.length, OPENING), BUDGET_MS);
}
