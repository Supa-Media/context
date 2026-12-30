/**
 * Finishing `**` or `==` by hand where Markdown would not take it.
 *
 * Two things people type and mean that Markdown reads as plain stars: a space
 * before the closing mark (`==some words ==`), and a mark at the start of one
 * paragraph closed at the end of another. When the closing pair is typed, the
 * words between are formatted the way the button would: the space outside, and
 * each line or list item with marks of its own. Undo gives back what was typed.
 */

import { ChangeSet, EditorSelection, Text } from "@codemirror/state";
import { isolateHistory } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { inLiteral } from "../emoji/emojiInline";
import { blockPrefix, planToggle } from "../markerToggle";
import { plainAt } from "./inlineStyles";

/** How far up a closing mark at a line's end looks for its opening one. */
const LINES = 200;

/**
 * Where the unanswered opening pair for a closing one at `close` is, or `null`.
 * On the same line it is any that a word follows. Further up it has to be the
 * first thing on its line, and the closing one the last on its own, which is
 * somebody putting marks round whole paragraphs and nothing else.
 */
export function openingFor(doc: Text, close: number, pair: string): number | null {
  const line = doc.lineAt(close);
  const offset = close - line.from;
  for (let at = line.text.lastIndexOf(pair, offset - pair.length - 1); at >= 0; at = at === 0 ? -1 : line.text.lastIndexOf(pair, at - 1)) {
    const next = line.text[at + pair.length];
    if (next === undefined || /\s/.test(next) || next === pair[0] || line.text[at - 1] === pair[0]) continue;
    if (plainAt(line.text, at, pair.length)) return line.text.slice(at + pair.length, offset).trim() === "" ? null : line.from + at;
  }
  // After a space, or with no words before it, the pair opens something new.
  if (offset <= blockPrefix(line.text) || !/\S/.test(line.text[offset - 1] ?? " ")) return null;
  if (line.text.slice(offset + pair.length).trim() !== "") return null;
  for (let number = line.number - 1; number >= Math.max(1, line.number - LINES); number -= 1) {
    const { from, text } = doc.line(number);
    const start = blockPrefix(text);
    if (text.startsWith(pair, start) && /^[^\s*=~]/.test(text.slice(start + pair.length)) && plainAt(text, start, pair.length)) return from + start;
  }
  return null;
}

export const typedMarks = EditorView.inputHandler.of((view, from, to, text, insert) => {
  if (from !== to || !/^[*=~]$/.test(text) || view.state.readOnly || view.state.selection.ranges.length !== 1) return false;
  const { doc } = view.state;
  const line = doc.lineAt(from);
  const offset = from - line.from;
  if (line.text[offset - 1] !== text || line.text[offset - 2] === text || line.text[offset] === text) return false;
  // In code, or a stretch of code still being typed.
  if (inLiteral(view.state, from) || line.text.slice(0, offset).split("`").length % 2 === 0) return false;
  const pair = text + text;
  const close = from - 1;
  // It closes something already: Markdown has it.
  const typed = line.text.slice(0, offset) + text + line.text.slice(offset);
  if (!plainAt(typed, offset - 1, 2)) return false;
  const typedDoc = doc.replace(from, from, Text.of([text]));
  const open = openingFor(typedDoc, close, pair);
  if (open === null) return false;

  const bare = ChangeSet.of([{ from: open, to: open + 2 }, { from: close, to: close + 2 }], typedDoc.length);
  const words = bare.apply(typedDoc);
  const plan = planToggle(words.toString(), EditorSelection.range(open, close - 2), pair, pair, "add");
  if (plan.changes.length === 0) return false;
  const formatted = ChangeSet.of(plan.changes, words.length);
  view.dispatch(insert());
  view.dispatch({
    changes: bare.compose(formatted),
    selection: { anchor: formatted.mapPos(close - 2, 1) },
    annotations: isolateHistory.of("full"),
    scrollIntoView: true,
    userEvent: "input.format",
  });
  return true;
});
