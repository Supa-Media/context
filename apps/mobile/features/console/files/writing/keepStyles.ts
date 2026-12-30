/**
 * Deleting and replacing, by what is on screen.
 *
 * With Show Markdown off a selection can start inside a bold word and end
 * inside a link, and the marks between are not on screen to be seen going.
 * Deleted as characters, one `**` went and the other stayed: three random
 * selections in four left stray stars, half an address or a broken link in the
 * note (audit of 2026-12-30). So here an edit takes the letters somebody can
 * see, and a mark goes only with all of the words it is for.
 *
 * What is left is then read back. Where Markdown would not take it, as in
 * `**bold **` once the last word of a bold phrase is deleted, the paragraph is
 * written again from its letters (`inlineStyles.ts`), with the space outside.
 * `carry` remembers that the space was bold, so typing on is still bold, and
 * the stars do not come and go at every space of a phrase being typed.
 */

import { ChangeSet, EditorState, StateEffect, StateField, type Extension, type Text, type Transaction, type TransactionSpec } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { hiddenMarksIn, symbolsHidden } from "../livePreview/symbols";
import { frontmatterRange } from "../livePreview/frontmatter";
import { blockAround } from "../markerToggle";
import { wordsStart } from "./lineOpening";
import { readsAs, unitsOf, writeLetters, type Letter, type Piece } from "./inlineStyles";

const LITERAL = new Set(["FencedCode", "CodeBlock", "HTMLBlock", "CommentBlock", "Table"]);

function literal(state: EditorState, at: number): boolean {
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(at, 1); node !== null; node = node.parent) {
    if (LITERAL.has(node.name)) return true;
  }
  return state.doc.line(1).text.trimEnd() === "---" && at < (frontmatterRange(state.doc.toString())?.to ?? 0);
}

/** Something with marks and words: bold, a link, a stretch of code. */
interface Construct extends Piece {
  /** A link to a note drawn by its own name, which is also its address. */
  readonly bare: string | null;
}

const WITH_MARKS = new Set(["StrongEmphasis", "Emphasis", "Strikethrough", "Highlight", "Underline", "InlineCode", "Link"]);

function constructsIn(state: EditorState, from: number, to: number): Construct[] {
  const wiki: Construct[] = [];
  const text = state.sliceDoc(from, to);
  for (const link of text.matchAll(/!?\[\[([^[\]\n]+)\]\]/g)) {
    if (link[0].startsWith("!")) continue;
    const start = from + link.index;
    wiki.push({ from: start, to: start + link[0].length, bare: link[1]!.includes("|") ? null : link[1]! });
  }
  const out: Construct[] = [...wiki];
  syntaxTree(state).iterate({
    from,
    to,
    enter(node) {
      if (!WITH_MARKS.has(node.name) || wiki.some((link) => node.from >= link.from && node.to <= link.to)) return;
      out.push({ from: node.from, to: node.to, bare: null });
    },
  });
  return out;
}

interface Edit {
  readonly changes: { from: number; to: number; insert: string }[];
  /** Where what is typed goes. */
  readonly at: number;
}

/** The part of `from`…`to` an edit takes, with `insert` in its place. */
function visibleEdit(state: EditorState, from: number, to: number, insert: string): Edit {
  const start = state.doc.lineAt(from).from;
  const end = state.doc.lineAt(to).to;
  const hidden = hiddenMarksIn(state, start, end);
  const isHidden = (at: number): boolean => hidden.some((mark) => mark.from <= at && mark.to > at);
  const gone = new Uint8Array(end - start);
  gone.fill(1, from - start, to - start);
  const renamed: { from: number; to: number; insert: string }[] = [];
  // Inside out, so a link's words are settled before the bold round it.
  const constructs = constructsIn(state, start, end).sort((a, b) => a.to - a.from - (b.to - b.from));
  for (const each of constructs) {
    if (each.to <= from || each.from >= to) continue;
    if (each.from >= from && each.to <= to) continue;
    let left = "";
    for (let at = each.from; at < each.to; at += 1) if (!isHidden(at) && gone[at - start] === 0) left += state.sliceDoc(at, at + 1);
    if (left === "" && !(insert !== "" && from > each.from && to < each.to)) {
      gone.fill(1, each.from - start, each.to - start);
      continue;
    }
    const outside = from < each.from || to > each.to;
    if (each.bare !== null && outside) {
      gone.fill(0, each.from - start, each.to - start);
      renamed.push({ from: each.from, to: each.to, insert: `[[${each.bare}|${left}]]` });
      continue;
    }
    // Its own marks stay, wherever they are; a construct inside it has settled its own.
    for (const mark of hidden) {
      if (mark.from < each.from || mark.to > each.to) continue;
      const inner = constructs.find((other) => mark.from >= other.from && mark.to <= other.to);
      if (inner === each) gone.fill(0, mark.from - start, mark.to - start);
    }
  }
  const changes = [...renamed];
  for (let at = 0; at < gone.length; at += 1) {
    if (gone[at] === 0) continue;
    let stop = at;
    while (stop < gone.length && gone[stop] === 1) stop += 1;
    changes.push({ from: start + at, to: start + stop, insert: "" });
    at = stop;
  }
  // Where the first letter taken was, which is where somebody sees it go.
  const first = gone.indexOf(1);
  const place = first === -1 ? from : start + first;
  return { changes, at: renamed.some((link) => place > link.from && place < link.to) ? renamed.find((link) => place > link.from)!.to : place };
}

/** What a phrase's style goes on from after a space, until the caret goes somewhere else. */
interface Carry {
  /** Where the closing marks are, before the spaces. */
  readonly from: number;
  readonly marks: string;
  readonly caret: number;
}

const setCarry = StateEffect.define<Carry>();

const carry = StateField.define<Carry | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setCarry)) return effect.value;
    return transaction.docChanged || transaction.selection !== undefined ? null : value;
  },
});

function shorten(at: number, before: string, after: string): { from: number; to: number; insert: string } {
  let head = 0;
  const most = Math.min(before.length, after.length);
  while (head < most && before[head] === after[head]) head += 1;
  let tail = 0;
  while (tail < most - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  return { from: at + head, to: at + before.length - tail, insert: after.slice(head, after.length - tail) };
}

const CODE = /^`[^`]+`$/;

const PUNCTUATION = /^[\p{P}\p{S}]$/u;

/** The letters with their styles off a comma or a bracket at an edge that a plain letter is against, where a mark cannot stand. */
function bareEdges(letters: readonly Letter[]): Letter[] {
  const now = [...letters];
  const bare = (at: number, beside: Letter | undefined): void => {
    const { text, style } = now[at]!;
    if (style === null || beside === undefined || beside.text.trim() === "" || !PUNCTUATION.test(text)) return;
    now[at] = { text, style: style & (beside.style ?? 0) };
  };
  for (let at = now.length - 2; at >= 0; at -= 1) bare(at, now[at + 1]);
  for (let at = 1; at < now.length; at += 1) bare(at, now[at - 1]);
  return now;
}

/**
 * The block with only what the edit touches written again: the outermost
 * formatting at it, and what that now stands against. The rest of the
 * paragraph keeps the marks it was written with, `__` and `*` alike.
 */
function writtenNear(
  state: EditorState,
  block: { start: number; end: number },
  before: string,
  units: readonly Piece[],
  letters: readonly Letter[],
  edit: Edit,
  from: number,
  to: number,
): { text: string; at: number[] } | null {
  let low = Math.min(from, edit.at, ...edit.changes.map((change) => change.from));
  let high = Math.max(to, edit.at, ...edit.changes.map((change) => change.to));
  const constructs = constructsIn(state, block.start, block.end);
  for (let grew = true; grew; ) {
    grew = false;
    for (const each of constructs) {
      if (each.from > high || each.to < low || (each.from >= low && each.to <= high)) continue;
      low = Math.min(low, each.from);
      high = Math.max(high, each.to);
      grew = true;
    }
  }
  low -= block.start;
  high -= block.start;
  if (low < 0 || high > before.length) return null;
  const head = units.filter((unit) => unit.to <= low).length;
  const tail = units.filter((unit) => unit.from >= high).length;
  if (head + tail > letters.length) return null;
  const near = writeLetters(letters.slice(head, letters.length - tail));
  if (near === null) return null;
  const text = before.slice(0, low) + near.text + before.slice(high);
  if (!readsAs(text, letters)) return null;
  const rest = unitsOf(text).slice(letters.length - tail);
  return { text, at: [...units.slice(0, head).map((unit) => unit.from), ...near.at.map((at) => low + at), ...rest.map((unit) => unit.from)] };
}

function mended(state: EditorState, from: number, to: number, insert: string): TransactionSpec | null {
  const edit = visibleEdit(state, from, to, insert);
  const spec = [...edit.changes, ...(insert === "" ? [] : [{ from: edit.at, insert }])];
  const set = ChangeSet.of(spec, state.doc.length);
  const doc: Text = set.apply(state.doc);
  // After what was typed: a place at the edge of what went would map to before it.
  const caret = insert === "" ? set.mapPos(edit.at, 1) : set.mapPos(edit.at, -1) + insert.length;
  const simple = edit.changes.length === (from === to ? 0 : 1) && edit.at === from && edit.changes.every((change) => change.from === from && change.to === to && change.insert === "");

  if (insert.includes("\n")) return simple ? null : { changes: set, selection: { anchor: caret } };

  const block = blockAround(state.doc.toString(), from, to);
  const before = state.sliceDoc(block.start, block.end);
  const removed = (unit: Piece): boolean => edit.changes.some((change) => change.insert === "" && unit.from + block.start < change.to && unit.to + block.start > change.from);
  const letters: Letter[] = [];
  let typed = -1;
  /** Where the caret is in the last letter before it, when that is a link or code read whole. */
  let inside: number | null = null;
  const push = (text: string, style: number): void => {
    const last = letters[letters.length - 1];
    // Two stretches of code brought together are one: two backticks in a row mean something else.
    if (last !== undefined && CODE.test(last.text) && CODE.test(text)) {
      if (typed === letters.length) inside ??= last.text.length - 1;
      letters[letters.length - 1] = { text: last.text.slice(0, -1) + text.slice(1), style: last.style };
    } else letters.push({ text, style });
  };
  const units = unitsOf(before);
  const replaced = insert === "" ? undefined : units.find(removed);
  const type = (): void => {
    if (typed !== -1) return;
    const near = letters[letters.length - 1];
    const next = units.find((unit) => unit.from + block.start >= edit.at && !removed(unit));
    // A letter typed over others takes the first one's style; one between two styles takes the first.
    const style = replaced !== undefined ? replaced.style : near !== undefined && near.style !== null && set.mapPos(edit.at, -1) > block.start ? near.style : (next?.style ?? 0);
    // By UTF-16 unit, as `unitsOf` reads: half an emoji is a letter there.
    for (const char of insert.split("")) letters.push({ text: char, style: edit.at === from && from === to && insert.trim() !== "" ? null : style });
    typed = letters.length;
  };
  for (const unit of units) {
    if (unit.from + block.start >= edit.at) type();
    const within = typed === -1 && edit.at < unit.to + block.start && edit.at > unit.from + block.start;
    if (removed(unit) || within) {
      // A link or a stretch of code with words gone from it, or typed into it, is still one.
      let left = "";
      for (let at = unit.from; at < unit.to; at += 1) {
        if (within && at + block.start === edit.at) {
          left += insert;
          inside = left.length;
        }
        if (!removed({ from: at, to: at + 1 })) left += before[at];
      }
      if (left !== "" && unit.text.length > 1) push(left, unit.style);
      if (within) typed = letters.length;
      continue;
    }
    const renamed = edit.changes.find((change) => change.insert !== "" && change.from === unit.from + block.start && change.to === unit.to + block.start);
    push(renamed?.insert ?? unit.text, unit.style);
  }
  type();

  const start = set.mapPos(block.start, -1);
  const after = doc.sliceString(start, set.mapPos(block.end, 1));
  if (readsAs(after, letters)) return simple ? null : { changes: set, selection: { anchor: caret } };
  const written = writtenNear(state, block, before, units, letters, edit, from, to) ?? writeLetters(letters) ?? writeLetters(bareEdges(letters));
  if (written === null) return simple ? null : { changes: set, selection: { anchor: caret } };

  const last = letters[typed - 1];
  const at = typed === 0 ? block.start : block.start + written.at[typed - 1]! + (inside ?? last!.text.length);
  const effects: StateEffect<Carry>[] = [];
  if (last !== undefined && last.text.trim() === "" && (last.style ?? 0) !== 0) {
    let word = typed - 1;
    while (word >= 0 && letters[word]!.text.trim() === "") word -= 1;
    if (word >= 0) {
      const end = written.at[word]! + letters[word]!.text.length;
      const marks = written.text.slice(end, written.at[word + 1]!);
      if (marks !== "") effects.push(setCarry.of({ from: block.start + end, marks, caret: at }));
    }
  }
  return { changes: shorten(block.start, before, written.text), selection: { anchor: at }, effects };
}

/**
 * What a selection takes, when an end of it is at the very start of a line,
 * where a triple click and a drag down the margin put it. A bullet, a `#` or
 * the line break after the words is not a letter somebody typed over: writing
 * over a whole line leaves it the kind of line it was, on a line of its own,
 * and joining a line to the one above brings its words and not its marker.
 */
function letterRange(state: EditorState, from: number, to: number, typing: boolean): { from: number; to: number } {
  const first = state.doc.lineAt(from);
  const last = state.doc.lineAt(to);
  const range = { from, to };
  if (from === to) return range;
  if (typing && from === first.from) range.from = Math.min(from + wordsStart(state, first), to);
  if (to === last.from && last.number > first.number) {
    if (from !== first.from) range.to = to + wordsStart(state, last);
    else if (typing) range.to = Math.max(range.from, to - 1);
  }
  return range;
}

/** The single selection deleted as `byLetters` would, for Enter to go on from; `null` with nothing selected. */
export function withoutSelection(state: EditorState): TransactionSpec | null {
  const { main, ranges } = state.selection;
  if (main.empty || ranges.length !== 1) return null;
  const plain = { changes: { from: main.from, to: main.to }, selection: { anchor: main.from } };
  if (literal(state, main.from) || literal(state, main.to)) return plain;
  const { from, to } = letterRange(state, main.from, main.to, false);
  return mended(state, from, to, "") ?? { changes: { from, to }, selection: { anchor: from } };
}

const byLetters = EditorState.transactionFilter.of((transaction: Transaction) => {
  const state = transaction.startState;
  if (!transaction.docChanged || !symbolsHidden(state) || state.selection.ranges.length !== 1) return transaction;
  const typing = transaction.isUserEvent("input.type") && !transaction.isUserEvent("input.type.compose");
  if (!typing && !transaction.isUserEvent("delete") && !transaction.isUserEvent("input.paste")) return transaction;
  const parts: { from: number; to: number; insert: string }[] = [];
  transaction.changes.iterChanges((from, to, _from, _to, text) => parts.push({ from, to, insert: text.toString() }));
  const [part] = parts;
  if (part === undefined || parts.length !== 1) return transaction;
  const { insert } = part;
  // A letter typed where nothing is selected changes no style, unless it lands against a mark: `,**x` is stars.
  if (part.from === part.to && !(typing && (/^[ \t]$/.test(insert) || (/^[^\s*_~=`[\]<>\\]$/.test(insert) && /[*_~=]/.test(state.sliceDoc(Math.max(0, part.from - 1), part.from + 1)))))) return transaction;
  if (literal(state, part.from) || literal(state, part.to)) return transaction;
  const { from, to } = letterRange(state, part.from, part.to, typing);
  const as = from === part.from && to === part.to ? null : { changes: { from, to, insert }, selection: { anchor: from + insert.length } };
  const spec = mended(state, from, to, insert) ?? as;
  if (spec === null) return transaction;
  return { ...spec, userEvent: eventOf(transaction), scrollIntoView: true };
});

const EVENTS = ["delete.cut", "delete.backward", "delete.forward", "delete.selection", "delete", "input.paste", "input.type"];
const eventOf = (transaction: Transaction): string => EVENTS.find((event) => transaction.isUserEvent(event)) ?? "input";

const goOn = EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  const kept = state.field(carry, false) ?? null;
  // A keyboard that is still composing a word owns the text round it.
  if (kept === null || view.composing || from !== to || from !== kept.caret || state.readOnly || text.includes("\n")) return false;
  const spaces = state.sliceDoc(kept.from + kept.marks.length, from);
  const caret = kept.from + spaces.length + text.length;
  if (text.trim() === "") {
    view.dispatch({ changes: { from, insert: text }, selection: { anchor: from + text.length }, effects: setCarry.of({ ...kept, caret: from + text.length }), userEvent: "input.space", scrollIntoView: true });
    return true;
  }
  view.dispatch({ changes: [{ from: kept.from, to: kept.from + kept.marks.length }, { from, insert: text + kept.marks }], selection: { anchor: caret }, userEvent: "input.type", scrollIntoView: true });
  return true;
});

export function keepStyles(): Extension {
  return [carry, byLetters, goOn];
}
