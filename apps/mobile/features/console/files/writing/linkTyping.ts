/**
 * Typing a link to a note by hand.
 *
 * The second `[` writes the closing pair too, with the caret between them, so
 * what is typed is a link from its first letter. Typing `]` goes over the one
 * already there, Enter and Tab go past the end once the list of notes is
 * closed, and Backspace in an empty pair takes all of it.
 */

import { Prec, type EditorState, type Extension } from "@codemirror/state";
import { EditorView, keymap, type Command } from "@codemirror/view";
import { inLiteral } from "../emoji/emojiInline";

/** The text either side of a single caret on its own line, or `null`. */
function around(state: EditorState): { at: number; before: string; after: string } | null {
  const { ranges, main } = state.selection;
  if (ranges.length !== 1 || !main.empty || state.readOnly) return null;
  const line = state.doc.lineAt(main.head);
  const offset = main.head - line.from;
  return { at: main.head, before: line.text.slice(0, offset), after: line.text.slice(offset) };
}

const closing = EditorView.inputHandler.of((view, _from, _to, text) => {
  if (text !== "[" && text !== "]") return false;
  const caret = around(view.state);
  if (caret === null) return false;
  const { at, before, after } = caret;
  if (inLiteral(view.state, at)) return false;
  if (text === "]") {
    const over = /\[\[[^[\]]*\]$/.test(before) ? /^\]/.test(after) : /\[\[[^[\]]*$/.test(before) && /^\]\]/.test(after);
    if (!over) return false;
    view.dispatch({ selection: { anchor: at + 1 }, scrollIntoView: true });
    return true;
  }
  // Before a word, somebody is putting brackets round it.
  if (!/(?:^|[^[])\[$/.test(before) || !/^(?:$|[\s.,;:!?)"'’”*_=~|])/.test(after)) return false;
  view.dispatch({ changes: { from: at, insert: "[]]" }, selection: { anchor: at + 1 }, scrollIntoView: true, userEvent: "input.type" });
  return true;
});

const past: Command = (view) => {
  const caret = around(view.state);
  if (caret === null || !/\[\[[^[\]]*$/.test(caret.before) || inLiteral(view.state, caret.at)) return false;
  const rest = /^[^[\]]*\]\]/.exec(caret.after);
  if (rest === null) return false;
  view.dispatch({ selection: { anchor: caret.at + rest[0].length }, scrollIntoView: true });
  return true;
};

const emptyPair: Command = (view) => {
  const caret = around(view.state);
  if (caret === null || !caret.before.endsWith("[[") || !caret.after.startsWith("]]") || inLiteral(view.state, caret.at)) return false;
  view.dispatch({ changes: { from: caret.at - 2, to: caret.at + 2 }, scrollIntoView: true, userEvent: "delete.backward" });
  return true;
};

/** Ahead of the list and table keys, behind the list of notes, which is asked first while it is open. */
export function linkTyping(): Extension {
  return [closing, Prec.high(keymap.of([{ key: "Enter", run: past }, { key: "Tab", run: past }, { key: "Backspace", run: emptyPair }]))];
}
