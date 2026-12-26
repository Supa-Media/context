/**
 * The keys that make the caret's line a heading or a checkbox, and that link
 * the selected words (SUPA-344): ⌘⌥1 to ⌘⌥3, ⌘⇧9 and ⌘⇧K, Ctrl for ⌘ off a Mac.
 *
 * Without them, somebody who writes from the keyboard had to reach for the
 * right-click menu, which is a pointer's gesture. Web and desktop only, so this
 * is an extension `mount.ts` adds and not part of the shared `editorSetup.ts`:
 * the iPhone's web view is unchanged. The chords a menu prints are declared in
 * `design/keymap.ts`, and `noteShortcuts.test.ts` holds the two together.
 *
 * ## While the flag is off
 *
 * Every key answers `false`, so it does what it did before: ⌘⇧K deletes the
 * line (CodeMirror's own binding), and the rest go to the browser. On, that
 * key is the link, ahead of the delete.
 *
 * ## In a read-only note
 *
 * It answers `true` and writes nothing, for `markerKeymap`'s reason: the
 * browser's own action behind the chord (Firefox's console on Ctrl+Shift+K) is
 * a worse answer than none.
 *
 * ## In a table's cell
 *
 * A cell has no headings, checkboxes or lines of its own, so nothing is taken
 * there; the line these would write to is the table's source.
 */

import { EditorSelection, Prec, type Extension } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import { runCommand } from "./editorSetup";
import { noteShortcutsOn } from "./noteShortcutsFlag";

export type HeadingPrefix = "# " | "## " | "### ";

const lineOf = (view: EditorView) => view.state.doc.lineAt(view.state.selection.main.head);

/**
 * The caret's line as this heading, in place of whatever heading it was; the
 * heading it already is goes back to body text.
 */
export function toggleHeading(view: EditorView, prefix: HeadingPrefix): void {
  runCommand(view, { name: "lineStyle", prefix: lineOf(view).text.startsWith(prefix) ? "" : prefix });
}

/** A line's indent, its list mark and its checkbox, each optional. */
const LIST_LINE = /^(\s*)(?:([-*+]|\d{1,9}[.)])[ \t]+)?(?:\[[ xX]\](?:[ \t]+|$))?/;
const HAS_BOX = /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\](?:[ \t]|$)/;

/**
 * The caret's line as a checkbox, and back to plain words, ticked or not. A
 * list item keeps its mark and its indent and gains the box; a numbered one
 * keeps its number both ways.
 */
export function toggleCheckbox(view: EditorView): void {
  if (view.state.readOnly) return;
  const line = lineOf(view);
  const [marks = "", indent = "", bullet] = LIST_LINE.exec(line.text) ?? [];
  const numbered = bullet !== undefined && /\d/.test(bullet);
  const insert = HAS_BOX.test(line.text)
    ? `${indent}${numbered ? `${bullet} ` : ""}`
    : `${indent}${bullet ?? "-"} [ ] `;
  const changes = view.state.changes({ from: line.from, to: line.from + marks.length, insert });
  view.dispatch({
    changes,
    // After the new mark, not in front of it, so an empty line is ready to type on.
    selection: view.state.selection.map(changes, 1),
    scrollIntoView: true,
    userEvent: "input",
  });
  view.focus();
}

/**
 * Link the selected words through the Link sheet, or open `[[` at the caret.
 *
 * The words are never written over. With no sheet on this surface the pair
 * goes after them, which is `insertLink`'s own answer for words no link holds.
 */
export function linkWords(view: EditorView, askLink: ((words: string) => void) | undefined): void {
  if (view.state.readOnly) return;
  if (askLink === undefined && !view.state.selection.main.empty) {
    view.dispatch({ selection: EditorSelection.cursor(view.state.selection.main.to) });
  }
  runCommand(view, { name: "insertLink" }, askLink);
}

/** Whether the caret is in a widget's own editable text: a table's cell. */
function inWidget(view: EditorView): boolean {
  const at = view.root.activeElement;
  return at !== null && at !== view.contentDOM && view.contentDOM.contains(at);
}

/** `askLink` is read at the press: the editor is built once and its host's callbacks change under it. */
export function noteShortcuts(askLink: () => ((words: string) => void) | undefined): Extension {
  const key = (chord: string, run: (view: EditorView) => void) => ({
    key: chord,
    run: (view: EditorView): boolean => {
      if (!noteShortcutsOn() || inWidget(view)) return false;
      if (!view.state.readOnly) run(view);
      return true;
    },
  });
  // Ahead of `defaultKeymap`, whose ⌘⇧K deletes the line.
  return Prec.high(
    keymap.of([
      key("Mod-Alt-1", (view) => toggleHeading(view, "# ")),
      key("Mod-Alt-2", (view) => toggleHeading(view, "## ")),
      key("Mod-Alt-3", (view) => toggleHeading(view, "### ")),
      key("Mod-Shift-9", toggleCheckbox),
      key("Mod-Shift-k", (view) => linkWords(view, askLink())),
    ]),
  );
}
