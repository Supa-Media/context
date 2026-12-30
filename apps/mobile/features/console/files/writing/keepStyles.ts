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
import { stylesAt } from "./caretPlace";
import { closedStyles } from "./closeStyles";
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

const WITH_MARKS = new Set(["StrongEmphasis", "Emphasis", "Strikethrough", "Highlight", "Underline", "InlineCode", "Link", "Escape"]);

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

function mended(state: EditorState, from: number, to: number, insert: string, pasting = false): TransactionSpec | null {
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
    // What is pasted has styles of its own, on top of those it goes into.
    if (pasting) for (const unit of unitsOf(insert)) letters.push({ text: unit.text, style: unit.style | style });
    // By UTF-16 unit, as `unitsOf` reads: half an emoji is a letter there.
    else    for (const char of insert.split("")) letters.push({ text: char, style: edit.at === from && from === to && insert.trim() !== "" ? null : style });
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
  // Where the letters cannot be written in one phrase, what is pasted stands on its own.
  if (written === null && pasting) return pastedApart(state, from, to, insert);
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

/**
 * `from`…`to` deleted where one end is among words and the other in code or a
 * table: the words' end is settled by its letters, the other as characters.
 */
function halfLiteral(state: EditorState, from: number, to: number): TransactionSpec {
  const plain = { changes: { from, to }, selection: { anchor: from } };
  const first = literal(state, to);
  if (first === literal(state, from)) return plain;
  let words: SyntaxNode | null = syntaxTree(state).resolveInner(first ? from : to, first ? 1 : -1);
  while (words !== null && !/^(Paragraph|Task|ATXHeading\d)$/.test(words.name)) words = words.parent;
  if (words === null) return plain;
  const [start, end] = first ? [from, words.to] : [words.from, to];
  if (start < from || end > to) return plain;
  const near = state.update({ ...(mended(state, start, end, "") ?? { changes: { from: start, to: end } }), filter: false });
  const rest = near.state.update({ changes: first ? { from: near.changes.mapPos(end, 1), to: near.changes.mapPos(to, 1) } : { from, to: start }, filter: false });
  return { changes: near.changes.compose(rest.changes), selection: { anchor: first ? rest.changes.mapPos(near.state.selection.main.head) : from } };
}

/** A pasted line with formatting in it, whose marks cannot sit as they are among words already in bold: not `2*3*4`, nor an address. */
const isMarked = (text: string): boolean => /[*~=]/.test(text) && unitsOf(text.replace(/(\d)\*(?=\d)/g, "$1x")).some((unit) => unit.style !== 0);

/**
 * Two pieces of Markdown one after the other, each still read as it is on its
 * own: `**Done.**` against an `X`, or against another `**b**`, is stars.
 */
function seam(left: string, right: string): string {
  const raw = left + right;
  if (left === "" || right === "" || !/[*_~=]/.test(left.slice(-1) + right[0]!)) return raw;
  const letters = [...unitsOf(left), ...unitsOf(right)];
  if (readsAs(raw, letters)) return raw;
  return (writeLetters(letters) ?? writeLetters(bareEdges(letters)))?.text ?? raw;
}

/** Where the letters of `left` end in what `seam` made of the two. */
function seamAt(left: string, joined: string, raw: string): number {
  if (joined === raw || left === "") return left.length;
  return unitsOf(joined)[unitsOf(left).length - 1]?.to ?? left.length;
}

/**
 * What is pasted, on its own between the two halves of the bold or the link it
 * goes into, and against either as it was copied. `null` where the paste as it
 * came does that.
 */
function pastedApart(state: EditorState, from: number, to: number, insert: string): TransactionSpec | null {
  const removal = from === to ? { selection: { anchor: from } } : (mended(state, from, to, "") ?? { changes: { from, to }, selection: { anchor: from } });
  const gone = state.update({ ...removal, filter: false });
  const closed = closedStyles(gone.state, "keep");
  const split = gone.state.update({ ...closed, filter: false });
  const at = split.state.selection.main.head;
  const { start, end } = blockAround(split.state.doc.toString(), at, at);
  const before = split.state.sliceDoc(start, at);
  const after = split.state.sliceDoc(at, end);
  const lastLine = insert.lastIndexOf("\n") + 1;
  let text: string;
  let caret: number;
  if (lastLine === 0) {
    const head = seam(before, insert);
    text = seam(head, after);
    caret = seamAt(head, text, head + after);
  } else {
    const firstLine = insert.indexOf("\n");
    const last = insert.slice(lastLine);
    const head = seam(before, insert.slice(0, firstLine)) + insert.slice(firstLine, lastLine);
    const tail = seam(last, after);
    text = head + tail;
    caret = head.length + seamAt(last, tail, last + after);
  }
  if (closed === null && from === to && text === before + insert + after) return null;
  const put = split.state.update({ changes: shorten(start, before + after, text), filter: false });
  return { changes: gone.changes.compose(split.changes).compose(put.changes), selection: { anchor: start + caret } };
}

/** The whole link, when all of its words are pasted over with another link: one cannot sit in the other. */
function wholeLink(state: EditorState, from: number, to: number, insert: string): { from: number; to: number } {
  if (from === to || !/\]\(|\[\[/.test(insert)) return { from, to };
  const covered = (start: number, end: number): boolean => {
    const hidden = hiddenMarksIn(state, start, end);
    for (let at = start; at < end; at += 1) if (!hidden.some((mark) => mark.from <= at && mark.to > at)) return false;
    return true;
  };
  const line = state.doc.lineAt(from);
  const link = constructsIn(state, line.from, line.to).find(
    (each) => each.from <= from && each.to >= to && /^\[/.test(state.sliceDoc(each.from, each.from + 1)) && covered(each.from, from) && covered(to, each.to),
  );
  return link === undefined ? { from, to } : { from: link.from, to: link.to };
}

/** The single selection deleted as `byLetters` would, for Enter to go on from; `null` with nothing selected. */
export function withoutSelection(state: EditorState): TransactionSpec | null {
  const { main, ranges } = state.selection;
  if (main.empty || ranges.length !== 1) return null;
  if (literal(state, main.from) || literal(state, main.to)) return halfLiteral(state, main.from, main.to);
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
  const settled = (spec: TransactionSpec): TransactionSpec => ({ ...spec, userEvent: eventOf(transaction), scrollIntoView: true });
  const [fromLiteral, toLiteral] = [literal(state, part.from), literal(state, part.to)];
  const pasting = transaction.isUserEvent("input.paste");
  const marked = pasting && !insert.includes("\n") && isMarked(insert);
  const styled = marked && stylesAt(state, part.from).length > 0;
  if (pasting && (insert.includes("\n") || (marked && !styled && part.from === part.to)) && !fromLiteral && !toLiteral) {
    const apart = pastedApart(state, part.from, part.to, insert);
    return apart === null ? transaction : settled(apart);
  }
  // A letter typed where nothing is selected changes no style, unless it lands against a mark: `,**x` is stars.
  if (part.from === part.to && !styled && !(typing && (/^[ \t]$/.test(insert) || (/^[^\s*_~=`[\]<>\\]$/.test(insert) && /[*_~=]/.test(state.sliceDoc(Math.max(0, part.from - 1), part.from + 1)))))) return transaction;
  if (fromLiteral !== toLiteral) {
    const gone = halfLiteral(state, part.from, part.to);
    const cut = state.update({ ...gone, filter: false });
    const at = cut.state.selection.main.head;
    const apart = pasting && !literal(cut.state, at) ? pastedApart(cut.state, at, at, insert) : null;
    if (apart !== null) return settled({ changes: cut.changes.compose(cut.state.update({ ...apart, filter: false }).changes), selection: apart.selection! });
    return settled({ changes: cut.changes.compose(cut.state.changes({ from: at, insert })), selection: { anchor: at + insert.length } });
  }
  if (fromLiteral) return transaction;
  const over = pasting ? wholeLink(state, part.from, part.to, insert) : part;
  const { from, to } = letterRange(state, over.from, over.to, typing);
  const as = from === part.from && to === part.to ? null : { changes: { from, to, insert }, selection: { anchor: from + insert.length } };
  const spec = mended(state, from, to, insert, pasting) ?? as;
  if (spec === null) return transaction;
  return settled(spec);
});

const EVENTS = ["delete.cut", "delete.backward", "delete.forward", "delete.selection", "delete", "input.paste", "input.type"];
const eventOf = (transaction: Transaction): string => EVENTS.find((event) => transaction.isUserEvent(event)) ?? "input";

const goOn = EditorView.inputHandler.of((view, from, to, text) => {
  const { state } = view;
  const kept = state.field(carry, false) ?? null;
  // A keyboard that is still composing a word owns the text round it.
  if (kept === null || view.composing || from !== to || from !== kept.caret || state.readOnly || text.includes("\n")) return false;
  // Against the marks of the next phrase its own would be read with them.
  if (/[*_~=]/.test(state.sliceDoc(from, from + 1))) return false;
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
