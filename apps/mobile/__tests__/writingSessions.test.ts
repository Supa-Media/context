/**
 * @jest-environment jsdom
 *
 * Random writing sessions on a mounted editor, by a fixed seed: click
 * somewhere, select, type, press Enter or Backspace, among bold, links, code
 * and the rest. After every edit the words on screen are what they were with
 * only that edit made, and the caret is where it was made. A mark left behind,
 * a letter lost and a caret thrown across the line all fail here first.
 * Raise `SESSIONS` and change `SEED` to look for more.
 */

import { expect, test } from "@jest/globals";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, runScopeHandlers } from "@codemirror/view";
import { editorExtensions } from "../features/console/files/editorSetup";
import { hiddenMarksIn } from "../features/console/files/livePreview/symbols";

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

const SESSIONS = Number(process.env.SESSIONS ?? 250);
const SEED = Number(process.env.SEED ?? 7);
const BITS = [
  "one", "two three", "**bold two**", "*it*", "==hi there==", "~~no~~", "***both***", "<u>un der</u>", "[[Plan]]",
  "[[a/Plan|the plan]]", "[site](https://a.b)", "`code x`", "**a *b* c**", "__o k__", "\n\n", "\n\n",
];
const WORDS = ["x", "ab c", "d, e", "new words", "f "];
const CODES: Record<string, number> = { Enter: 13, Backspace: 8 };
/** Past the title, which has rules of its own. */
const START = "# T\n\n".length;

function randoms(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

/** The letters on screen up to `end`. */
function seen(state: EditorState, end = state.doc.length): string {
  const hidden = hiddenMarksIn(state, 0, state.doc.length);
  const text = state.doc.toString();
  let out = "";
  for (let at = 0; at < end; at += 1) if (!hidden.some((mark) => mark.from <= at && mark.to > at)) out += text[at];
  return out;
}

function type(view: EditorView, char: string): void {
  const { from, to } = view.state.selection.main;
  const insert = () => view.state.update({ changes: { from, to, insert: char }, selection: { anchor: from + 1 }, userEvent: "input.type" });
  if (!view.state.facet(EditorView.inputHandler).some((handler) => handler(view, from, to, char, insert))) view.dispatch(insert());
}

const press = (view: EditorView, key: string): boolean =>
  runScopeHandlers(view, new KeyboardEvent("keydown", { key, keyCode: CODES[key] } as KeyboardEventInit), "editor");

/** One edit, or `null` when there is nothing to check in it; otherwise what went wrong, or "". */
function edit(view: EditorView, random: (below: number) => number): string | null {
  const { state } = view;
  const { from, to, empty } = state.selection.main;
  const was = seen(state);
  const [start, end] = [seen(state, from).length, seen(state, to).length];
  if (start === end && !empty) return null;
  // Whole lines typed over stay lines of their own.
  const lines = !empty && from === state.doc.lineAt(from).from && to === state.doc.lineAt(to).from;
  const act = ["Backspace", "Enter", "type", "type"][random(4)]!;
  let wanted: string;
  let caret: number | null = null;
  if (act === "Backspace") {
    // Joining a line to the one above, and spaces before any word, which go as one, are `writingKeys.test.ts`.
    if (start === end && (start <= 3 || /(?:^|\n)[ \t]*$/.test(was.slice(0, start)))) return null;
    caret = start === end ? start - 1 : start;
    wanted = was.slice(0, caret) + was.slice(end);
    press(view, act);
  } else if (act === "Enter") {
    if (start <= 3) return null;
    wanted = was.slice(0, start) + was.slice(end);
    press(view, act);
  } else {
    const words = WORDS[random(WORDS.length)]!;
    wanted = was.slice(0, start) + words + (lines ? "\n" : "") + was.slice(end);
    caret = start + words.length;
    for (const char of words) type(view, char);
  }
  const now = view.state;
  // How many blank lines Enter leaves is held by `writingKeys.test.ts`.
  const plain = (text: string): string => (act === "Enter" ? text.replace(/\s+/g, "") : text);
  const right = plain(seen(now)) === plain(wanted) && (caret === null || seen(now, now.selection.main.head).length === caret);
  return right ? "" : JSON.stringify({ act, from, to, before: state.doc.toString(), after: now.doc.toString(), caret: now.selection.main.head, wanted });
}

test("no edit in a random writing session leaves a stray mark, loses a letter or throws the caret", () => {
  const random = randoms(SEED);
  let edits = 0;
  for (let session = 0; session < SESSIONS; session += 1) {
    const words = Array.from({ length: 3 + random(5) }, () => BITS[random(BITS.length)]).join(" ");
    const doc = `# T\n\n${words.replace(/(?: *\n\n *)+/g, "\n\n").trim()}`;
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({
        doc,
        selection: { anchor: doc.length },
        extensions: editorExtensions({
          editable: true,
          editableCompartment: new Compartment(),
          handlers: { current: { onChange: () => {}, onSave: () => {} } },
        }),
      }),
    });
    for (let step = 0; step < 12 && view.state.doc.length > START + 3; step += 1) {
      const place = (): number => START + random(view.state.doc.length - START + 1);
      const [one, other] = [place(), place()];
      const inMark = (at: number): boolean => hiddenMarksIn(view.state, 0, view.state.doc.length).some((mark) => mark.from < at && mark.to > at);
      const way = random(3);
      if (way === 0) view.dispatch({ selection: { anchor: one }, userEvent: "select.pointer" });
      if (way === 1 && !inMark(one) && !inMark(other)) view.dispatch({ selection: { anchor: Math.min(one, other), head: Math.max(one, other) }, userEvent: "select.pointer" });
      const wrong = edit(view, random);
      if (wrong === null) continue;
      expect(wrong).toBe("");
      edits += 1;
    }
    view.destroy();
  }
  expect(edits).toBeGreaterThan(SESSIONS * 5);
});
