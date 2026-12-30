/**
 * A markdown mark typed over selected words wraps them instead of replacing
 * them.
 *
 * Select "Ruth", press `[` twice, and the note says `[[Ruth]]` — a link to the
 * note named Ruth. Press `*` twice and it is bold, `=` twice and it is
 * highlighted. That is what Obsidian, Typora and every other markdown editor
 * people arrive from do, and an editor that instead throws the words away and
 * leaves a lone `[` punishes the most ordinary thing anybody does with it.
 *
 * ## Why the words stay selected
 *
 * The doubled marks (`[[ ]]`, `** **`, `== ==`, `~~ ~~`) are each two presses
 * of one key. Keeping the same words selected after the first press is what
 * lets the second press wrap again rather than replace. The second press is
 * worked out from the words as they were before the first, so `**` over five
 * lines is each line in bold, and never two stars at either end of a block,
 * which Markdown reads as stars.
 *
 * ## Why it runs the Bold button's own rule
 *
 * A mark put at the two ends of a selection is only formatting when the
 * selection is one stretch of one line with no space at its ends. `planToggle`
 * already knows about spaces, list markers, code, tables and formatting the
 * selection half covers, so typing `==` and pressing Highlight do one thing.
 *
 * ## Why an input handler and not a key binding
 *
 * A key binding sees the physical key, and `[` is a different key on a German
 * keyboard, and no key at all on a phone, where the character arrives from the
 * on-screen keyboard as text input. The input handler sees the character
 * whichever way it came, which is why the web console, the Mac app and the
 * phone's editor all get this from the one line in `editorExtensions`.
 *
 * Only a single typed character counts. A paste of `**`, or an IME composing
 * several characters, is not a mark pressed over a selection and replaces it
 * as before.
 *
 * ## Why not `input.type`
 *
 * The change is tagged `input.wrap`. Autocompletion opens on `input.type`, and
 * `[[Ruth` with the caret after "Ruth" would otherwise open the note list over
 * words the person has just finished choosing — the opposite of asking.
 *
 * Nothing here touches React, react-native or the DOM: like `editorSetup.ts`,
 * it is compiled into the phone's guest bundle as well as the browser's.
 */

import { ChangeSet, EditorSelection, StateEffect, StateField, type EditorState, type Extension, type SelectionRange } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { planToggle, segmentsOf } from "./markerToggle";

/** Each mark that wraps a selection, and what closes it. */
export const WRAP_PAIRS: Readonly<Record<string, string>> = {
  "[": "]",
  "(": ")",
  "*": "*",
  _: "_",
  "=": "=",
  "~": "~",
  "`": "`",
};

/** A mark just typed over a selection, which the same key typed again goes on from. */
interface Wrapped {
  readonly key: string;
  readonly presses: number;
  /** Back to the words as they were before the first press. */
  readonly undo: ChangeSet;
  readonly before: EditorSelection;
}

const setWrapped = StateEffect.define<Wrapped>();

const wrapped = StateField.define<Wrapped | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setWrapped)) return effect.value;
    return transaction.docChanged || transaction.selection !== undefined ? null : value;
  },
});

/** `from`…`to`, dragged the way `like` was. */
const facing = (like: SelectionRange, from: number, to: number): SelectionRange =>
  like.anchor <= like.head ? EditorSelection.range(from, to) : EditorSelection.range(to, from);

type Plan = { changes: ChangeSet; range: SelectionRange };

/** The mark at both ends of the words, less the spaces at either end. */
function around(doc: string, range: SelectionRange, open: string, close: string, eachLine: boolean): Plan {
  const pieces = eachLine ? segmentsOf(doc, range.from, range.to) : [];
  if (pieces.length === 0) {
    const text = doc.slice(range.from, range.to);
    const words = text.trim() === "" ? text : text.trim();
    const from = range.from + text.indexOf(words);
    pieces.push({ from, to: from + words.length });
  }
  const changes = ChangeSet.of(pieces.flatMap(({ from, to }) => [{ from, insert: open }, { from: to, insert: close }]), doc.length);
  const from = changes.mapPos(pieces[0]!.from, 1);
  const to = changes.mapPos(pieces[pieces.length - 1]!.to, -1);
  return { changes, range: facing(range, from, to) };
}

function toggled(doc: string, range: SelectionRange, marker: string): Plan {
  const plan = planToggle(doc, range, marker, marker, "add");
  return { changes: ChangeSet.of(plan.changes, doc.length), range: facing(range, plan.range.from, plan.range.to) };
}

/** What `presses` of `key` over `range` come to. */
function planFor(doc: string, range: SelectionRange, key: string, presses: number): Plan {
  const mark = key.repeat(presses);
  if (key === "[" || key === "(") return around(doc, range, mark, WRAP_PAIRS[key]!.repeat(presses), false);
  if ((key === "*" || key === "_") && presses <= 2) return toggled(doc, range, mark);
  if ((key === "=" || key === "~") && presses === 2) return toggled(doc, range, mark);
  if (key === "`" && presses === 1) return toggled(doc, range, mark);
  if (key === "*" && presses === 3) {
    const bold = toggled(doc, range, "**");
    const both = toggled(textAfter(doc, bold.changes), bold.range, "*");
    return { changes: bold.changes.compose(both.changes), range: both.range };
  }
  return around(doc, range, mark, mark, true);
}

const textAfter = (doc: string, changes: ChangeSet): string => {
  let out = "";
  let at = 0;
  changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    out += doc.slice(at, from) + inserted.toString();
    at = to;
  }, true);
  return out + doc.slice(at);
};

function wrap(state: EditorState, key: string) {
  const last = state.field(wrapped, false) ?? null;
  const again = last !== null && last.key === key;
  const presses = again ? last.presses + 1 : 1;
  const before = again ? last.before : state.selection;
  const start = again ? last.undo : ChangeSet.empty(state.doc.length);
  const words = start.apply(state.doc);

  let changes = ChangeSet.empty(words.length);
  const ranges: SelectionRange[] = [];
  let doc = words.toString();
  // One selection at a time, each over the text the one before it left.
  for (const original of before.ranges) {
    const range = original.map(changes);
    const plan = range.empty
      ? { changes: ChangeSet.of({ from: range.from, insert: key }, doc.length), range: EditorSelection.cursor(range.from + 1) }
      : planFor(doc, range, key, presses);
    for (let index = 0; index < ranges.length; index += 1) ranges[index] = ranges[index]!.map(plan.changes);
    ranges.push(plan.range);
    doc = textAfter(doc, plan.changes);
    changes = changes.compose(plan.changes);
  }
  return {
    changes: start.compose(changes),
    selection: EditorSelection.create(ranges, before.mainIndex),
    effects: setWrapped.of({ key, presses, undo: changes.invert(words), before }),
    scrollIntoView: true,
    userEvent: "input.wrap",
  };
}

export function wrapOnType(): Extension {
  return [
    wrapped,
    EditorView.inputHandler.of((view, _from, _to, text) => {
      const { state } = view;
      if (WRAP_PAIRS[text] === undefined || state.readOnly || state.selection.ranges.every((range) => range.empty)) return false;
      view.dispatch(wrap(state, text));
      return true;
    }),
  ];
}
